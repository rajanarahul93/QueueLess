import type { Role, Settings, User } from '@queueless/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.ts';

export function useSession() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<{ user: User | null }>('/api/auth/me').then((r) => r.user),
    staleTime: 60_000,
  });
}

export function useClinic() {
  return useQuery({ queryKey: ['clinic'], queryFn: () => api.get<Settings>('/api/clinic'), staleTime: 5 * 60_000 });
}

export const useTimezone = () => useClinic().data?.timezone ?? 'Asia/Kolkata';

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/api/auth/logout'),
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
  admin: '/admin/doctors',
};
