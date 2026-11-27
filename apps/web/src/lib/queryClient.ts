import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Keep a page's data for half an hour after leaving it (the default is five
        // minutes), so coming back shows it at once while a fresh copy is fetched.
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        // Retrying a 4xx never helps; retry network and server errors a couple of times.
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
      },
    },
  });
}

export const queryClient = createQueryClient();
