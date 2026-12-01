'use client';

import { usePathname } from 'next/navigation';
import { routeParam } from './route-param';

/**
 * Use instead of `useParams()` on dynamic routes. The static export prebuilds
 * one shell per route, so `useParams()` reports the build-time placeholder ("_")
 * on a direct load. `usePathname()` comes from the browser's address.
 */
export function useRouteParam(pattern: string): string {
  return routeParam(usePathname(), pattern);
}
