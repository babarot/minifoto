import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { basePath } from '@/api/place'
import { CollectionPage } from '@/pages/CollectionPage'
import { LibraryPage } from '@/pages/LibraryPage'
import { Frame } from './Frame'
import { orReload } from './stale'

const router = createBrowserRouter(
  [
    {
      element: <Frame />,
      children: [
        {
          path: '/',
          element: <LibraryPage />,
          // The page itself shows the photo, over the list it stays with
          children: [{ path: 'photo/:month/:id', element: null }],
        },
        { path: 'collection', element: <CollectionPage /> },
        // The map is large and seldom opened, so it is loaded when it is
        { path: 'map', lazy: () => orReload(async () => ({ Component: (await import('@/pages/MapPage')).MapPage })) },
      ],
    },
  ],
  { basename: basePath(document.baseURI) },
)

export function App() {
  return <RouterProvider router={router} />
}
