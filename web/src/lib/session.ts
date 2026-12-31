import type { ClinicInfo, Role, User } from '@queueless/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.ts';
import { useSubmit } from './submit.ts';

export function useSession() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<{ user: User | null }>('/api/auth/me').then((r) => r.user),
    staleTime: 60_000,
  });
}

export function useClinic() {
  return useQuery({ queryKey: ['clinic'], queryFn: () => api.get<ClinicInfo>('/api/clinic'), staleTime: 5 * 60_000 });
}

export const useTimezone = () => useClinic().data?.timezone ?? 'Asia/Kolkata';

export function useLogout() {
  const client = useQueryClient();
  return useSubmit({
    mutationFn: (_: void, attempt) => api.post('/api/auth/logout', undefined, attempt),
    // Clear everything, so the next person on a shared computer sees none of it.
    onSuccess: () => {
      client.clear();
      window.location.assign('/');
    },
  });
}

export const HOME: Record<Role, string> = {
  patient: '/visits',
  receptionist: '/reception',
  doctor: '/consulting',
  admin: '/admin',
};
