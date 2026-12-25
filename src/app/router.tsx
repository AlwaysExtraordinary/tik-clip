import { createBrowserRouter } from 'react-router-dom';
import { MainLayout } from '@/components/layout/MainLayout';
import { RootRedirect } from '@/components/layout/RootRedirect';
import { VideosPage } from '@/pages/VideosPage';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <MainLayout />,
    children: [
      {
        index: true,
        element: <RootRedirect />,
      },
      {
        path: 'clips',
        element: null,
      },
      {
        path: 'videos',
        element: <VideosPage />,
      },
      {
        path: 'videos/:videoId',
        element: null,
      },
      {
        path: 'coverflow',
        element: null,
      },
      {
        path: 'browser',
        element: null,
      },
    ],
  },
]);
