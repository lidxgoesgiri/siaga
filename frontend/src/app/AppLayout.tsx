import { Outlet, ScrollRestoration } from 'react-router'

/** Root of every page. ScrollRestoration starts new pages at the top and restores it on back. */
export function AppLayout() {
  return (
    <>
      <Outlet />
      <ScrollRestoration />
    </>
  )
}
