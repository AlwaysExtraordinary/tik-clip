use http_range::HttpRange;
use std::fs::File;
use std::io::{ErrorKind, Read, Seek, SeekFrom};
use std::path::PathBuf;
use tauri::http::{
    header::{
        ACCEPT_RANGES, ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS,
        ACCESS_CONTROL_ALLOW_ORIGIN, ACCESS_CONTROL_EXPOSE_HEADERS, ACCESS_CONTROL_MAX_AGE,
        CACHE_CONTROL, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE,
    },
    Method, Request, Response, StatusCode,
};

/// 单次 Range / 初始分片最大读取大小（2MB），兼顾 seek 响应速度与 IPC 内存拷贝开销
const MAX_CHUNK_SIZE: u64 = 2 * 1024 * 1024;

/// 从文件当前偏移精确读取最多 `max_bytes` 字节，避免 `read_to_end` 额外触发一次 EOF read 系统调用
fn read_chunk(file: &mut File, max_bytes: usize) -> std::io::Result<Vec<u8>> {
    let mut buffer = vec![0u8; max_bytes];
    let mut total_read = 0;

    while total_read < max_bytes {
        match file.read(&mut buffer[total_read..]) {
            Ok(0) => break,
            Ok(n) => total_read += n,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }

    buffer.truncate(total_read);
    Ok(buffer)
}

/// 处理 stream:// 协议的流式媒体请求，支持 HTTP Range（206 Partial Content）分片、禁用磁盘二次缓存和 CORS
pub fn handle_stream_request(
    request: Request<Vec<u8>>,
) -> Result<Response<Vec<u8>>, Box<dyn std::error::Error + Send + Sync>> {
    // 处理 CORS 预检请求
    if request.method() == Method::OPTIONS {
        return Ok(Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(
                ACCESS_CONTROL_ALLOW_HEADERS,
                "Range, Content-Type, Origin, Accept",
            )
            .header(
                ACCESS_CONTROL_EXPOSE_HEADERS,
                "Content-Range, Content-Length, Accept-Ranges, Cache-Control",
            )
            .header(ACCESS_CONTROL_MAX_AGE, "86400")
            .body(Vec::new())?);
    }

    let raw_path = request.uri().path();
    let decoded_path = percent_encoding::percent_decode_str(raw_path)
        .decode_utf8_lossy()
        .to_string();

    let clean_path = decoded_path.trim_start_matches('/');

    #[cfg(target_os = "windows")]
    let file_path = PathBuf::from(clean_path);

    #[cfg(not(target_os = "windows"))]
    let file_path = PathBuf::from(format!("/{}", clean_path));

    // 直接打开文件并复用句柄查询元数据，避免 exists() + is_file() + metadata() 三次重复 stat 系统调用
    let mut file = match File::open(&file_path) {
        Ok(f) => f,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Ok(Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(CONTENT_TYPE, "text/plain")
                .body(format!("File not found: {}", file_path.display()).into_bytes())?);
        }
        Err(err) => return Err(Box::new(err)),
    };

    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Ok(Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(CONTENT_TYPE, "text/plain")
            .body(format!("Not a file: {}", file_path.display()).into_bytes())?);
    }

    let total_len = metadata.len();

    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let mime_type = match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "ogv" | "ogg" => "video/ogg",
        "avi" => "video/x-msvideo",
        "ts" | "m2ts" => "video/mp2t",
        "flv" => "video/x-flv",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "flac" => "audio/flac",
        "oga" | "opus" => "audio/ogg",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "gif" => "image/gif",
        _ => "application/octet-stream",
    };

    // 使用 Cache-Control: no-store 禁止 WebView 将本地大视频分片二次落盘写入系统盘 HTTP 磁盘缓存
    let response_builder = Response::builder()
        .header(CONTENT_TYPE, mime_type)
        .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(
            ACCESS_CONTROL_ALLOW_HEADERS,
            "Range, Content-Type, Origin, Accept",
        )
        .header(
            ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges, Cache-Control",
        )
        .header(ACCEPT_RANGES, "bytes")
        .header(CACHE_CONTROL, "no-store");

    // 处理 HEAD 请求
    if request.method() == Method::HEAD {
        return Ok(response_builder
            .status(StatusCode::OK)
            .header(CONTENT_LENGTH, total_len)
            .body(Vec::new())?);
    }

    // 处理 Range 请求 (HTTP 206 Partial Content)
    if let Some(range_header) = request.headers().get(RANGE) {
        let range_str = range_header.to_str().unwrap_or("");
        if let Ok(ranges) = HttpRange::parse(range_str, total_len) {
            if let Some(first_range) = ranges.first() {
                let start = first_range.start;
                let length = first_range.length.min(MAX_CHUNK_SIZE);
                let end = start
                    .saturating_add(length)
                    .saturating_sub(1)
                    .min(total_len.saturating_sub(1));
                let bytes_to_read = if total_len == 0 || length == 0 {
                    0
                } else {
                    end.saturating_sub(start) + 1
                };

                if total_len > 0 && start < total_len {
                    file.seek(SeekFrom::Start(start))?;
                    let buffer = read_chunk(&mut file, bytes_to_read as usize)?;
                    let actual_len = buffer.len() as u64;
                    let actual_end = if actual_len == 0 {
                        start
                    } else {
                        start + actual_len - 1
                    };

                    return Ok(response_builder
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(
                            CONTENT_RANGE,
                            format!("bytes {}-{}/{}", start, actual_end, total_len),
                        )
                        .header(CONTENT_LENGTH, actual_len)
                        .body(buffer)?);
                }
            }
        }

        // 无效 Range 范围
        return Ok(response_builder
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(CONTENT_RANGE, format!("bytes */{}", total_len))
            .body(Vec::new())?);
    }

    // 无 Range 头部时的默认请求（保护大文件不 OOM，最多返回前 2MB）
    let bytes_to_read = total_len.min(MAX_CHUNK_SIZE);
    let buffer = if bytes_to_read > 0 {
        read_chunk(&mut file, bytes_to_read as usize)?
    } else {
        Vec::new()
    };
    let actual_len = buffer.len() as u64;

    if actual_len < total_len && actual_len > 0 {
        Ok(response_builder
            .status(StatusCode::PARTIAL_CONTENT)
            .header(
                CONTENT_RANGE,
                format!("bytes 0-{}/{}", actual_len - 1, total_len),
            )
            .header(CONTENT_LENGTH, actual_len)
            .body(buffer)?)
    } else {
        Ok(response_builder
            .status(StatusCode::OK)
            .header(CONTENT_LENGTH, actual_len)
            .body(buffer)?)
    }
}
