/** Fictional people and doctors. Any resemblance to a real person is accidental. */
import type { Settings } from '@queueless/shared';

/** The same clinic as in migration 001, so a reset also undoes changes to the settings. */
export const CLINIC: Settings = {
  name: 'Asha Family Clinic',
  address: '14 Lakeview Road, Indiranagar, Bengaluru 560038',
  phone: '+91 80 5550 0142',
  emergencyNumber: '112',
  mentalHealthNumber: '14416',
  timezone: 'Asia/Kolkata',
  openingHours: 'Monday to Saturday, 9:00 am to 6:00 pm. Sunday, 10:00 am to 1:00 pm.',
  parkingInfo: 'Free two-wheeler parking at the entrance. Car parking is available on Lakeview Road.',
  paymentInfo: 'Pay at reception by cash, card or UPI after your visit. This app does not take payments.',
  whatToBring: 'Bring a photo ID, any previous prescriptions and recent test reports.',
  minNoticeMinutes: 30,
  maxDaysAhead: 30,
  cancelCutoffMinutes: 60,
  graceMinutes: 10,
  checkinOpensMinutes: 60,
  maxUpcoming: 3,
};

const FIRST = (
  'Aarav Aditi Akash Amrita Anil Anjali Bhavna Chirag Deepa Dev Esha Farhan Gauri Harish Imran Isha Jaya Kabir Kiran ' +
  'Lakshmi Manish Maya Mohan Neha Nikhil Omar Pooja Priya Rahima Rajesh Ritu Rohit Sana Sanjay Shreya Sunil Tara Uma Varun Zoya'
).split(' ');
const LAST = 'Agarwal Bose Chandra DSouza Gupta Hegde Joshi Kulkarni Mathew Mishra Nair Patel Reddy Shetty Verma'.split(
  ' ',
);

export const PATIENT_NAMES = FIRST.flatMap((first, i) =>
  [0, 1, 2, 3].map((k) => `${first} ${LAST[(i * 4 + k * 7) % LAST.length]}`),
);

export const REASONS = [
  'Fever',
  'Follow-up',
  'Persistent cough',
  'Routine check-up',
  'Test results',
  'Headaches',
  'Stomach pain',
  'Prescription review',
  '',
];

const WEEKDAYS = [1, 2, 3, 4, 5];
const h = (hour: number) => hour * 60;

export const DOCTORS: {
  name: string;
  email: string;
  specialty: string;
  bio: string;
  room: string;
  prefix: string;
  slot: number;
  /** True average used to generate history. The app only ever sees the resulting durations. */
  mean: number;
  fee: number;
  hours: [weekdays: number[], start: number, end: number][];
}[] = [
  {
    name: 'Dr Kavita Iyer',
    email: 'doctor@demo.test',
    specialty: 'General medicine',
    bio: 'Family physician for fevers, infections, blood pressure and routine check-ups.',
    room: 'Room 1',
    prefix: 'A',
    slot: 15,
    mean: 11,
    fee: 500,
    hours: [
      [[1, 2, 3, 4, 5, 6], h(9), h(13)],
      [WEEKDAYS, h(14), h(18)],
    ],
  },
  {
    name: 'Dr Sameer Khan',
    email: 'khan@demo.test',
    specialty: 'Paediatrics',
    bio: 'Care for babies, children and teenagers, including vaccinations and growth checks.',
    room: 'Room 2',
    prefix: 'B',
    slot: 20,
    mean: 15,
    fee: 600,
    hours: [
      [[1, 2, 3, 4, 5, 6], h(9.5), h(13.5)],
      [[7], h(10), h(13)],
    ],
  },
  {
    name: 'Dr Leela Thomas',
    email: 'thomas@demo.test',
    specialty: 'Dermatology',
    bio: 'Skin, hair and nail conditions, from acne and eczema to mole checks.',
    room: 'Room 3',
    prefix: 'C',
    slot: 15,
    mean: 9,
    fee: 800,
    hours: [[[1, 3, 5, 6], h(11), h(17)]],
  },
  {
    name: 'Dr Rohan Desai',
    email: 'desai@demo.test',
    specialty: 'Orthopaedics',
    bio: 'Joint, back and sports injuries, with follow-up after fractures.',
    room: 'Room 4',
    prefix: 'D',
    slot: 20,
    mean: 17,
    fee: 900,
    hours: [[[2, 4, 6], h(10), h(16)]],
  },
  {
    name: 'Dr Grace Fernandes',
    email: 'fernandes@demo.test',
    specialty: 'Gynaecology',
    bio: 'Women’s health, pregnancy care and routine screening.',
    room: 'Room 5',
    prefix: 'E',
    slot: 20,
    mean: 16,
    fee: 850,
    hours: [[WEEKDAYS, h(10), h(15)]],
  },
];
