import type { DoctorCard } from '@queueless/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api.ts';

export const useDoctors = () =>
  useQuery({ queryKey: ['doctors'], queryFn: () => api.get<DoctorCard[]>('/api/doctors') });
