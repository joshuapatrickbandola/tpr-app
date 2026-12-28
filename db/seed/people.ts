import type { Grade } from '@tpr/shared';

// Everyone here is made up. Emails start with "sample." so they can't match a real student.

const FIRST =
  'Alma Boyet Cherry Dindo Ella Franco Gia Harvey Ina Jett Kris Lorenz Mae Noel Odessa Pocholo Queenie Rico Shaira Toby Ulysses Vera Warren Xandro Yumi'.split(' ');
const LAST =
  'Villanueva Lumibao Dimaguiba Tiongson Soriano Magbanua Pacheco Ocampo Salonga Balingit Macaraeg Quizon Halili Navarrete Umali Dizon Yambao Zapanta Fonacier Escudero Jimeno Katigbak Legaspi Manalastas Paterno'.split(' ');
const TUTEE_FIRST =
  'Andrei Bea Carlo Danica Elijah Faith Gio Hannah Ivan Jasmine Karl Lianne Migo Nadine Oliver Pia Quino Rhea Stefan Tala Uriel Vina Waldo Xyla Yohan Zia Amiel Bianca Caleb Dana Emil Fiona Gelo Hazel Iñigo Jona Kian Lara Marco Nica Owen Patty Rafa Selah Tomas Una Vito Wena Yuan Zandra Aldrin Belle Cyrus Dette Enzo Freya Gab Honey Isko Jewel'.split(' ');

const pad = (n: number) => String(n).padStart(3, '0');
/** The same ID every time, so tests and screens can refer to a sample person. */
const sampleId = (kind: number, n: number) => `00000000-0000-4000-800${kind}-${String(n).padStart(12, '0')}`;

export interface SampleUser {
  id: string;
  email: string;
  full_name: string;
}

function user(n: number, label: string): SampleUser {
  const first = FIRST[n % FIRST.length]!;
  const last = LAST[(n + Math.floor(n / FIRST.length) * 7) % LAST.length]!;
  return { id: sampleId(1, n + 1), email: `sample.${label}@student.ateneo.edu`, full_name: `${first} ${last}` };
}

export const TUTORS: SampleUser[] = Array.from({ length: 106 }, (_, i) => user(i, `tutor${pad(i + 1)}`));

export const STAFF = (['ERDA', 'DEE', 'DLR'] as const).flatMap((division, d) =>
  (['deputy', 'pool'] as const).map((kind, k) => ({
    ...user(106 + d * 2 + k, `${division.toLowerCase()}.${kind}`),
    division,
    staff_kind: kind,
  })),
);

export interface SampleTutee {
  id: string;
  first_name: string;
  last_name: string;
  birth_date: string;
  assignments_allowed: boolean;
  health_note: string | null;
  /** Grade in the open version. */
  grade: Grade;
}

const HEALTH_NOTES: Record<number, string> = {
  2: 'Asthma. Keeps an inhaler in the bag.',
  20: 'Peanut allergy. Check snacks first.',
  41: 'Wears glasses. Sits near the board.',
};

/** 30 in Grade 5, then 30 in Grade 6. */
export const TUTEES: SampleTutee[] = TUTEE_FIRST.map((first_name, i) => {
  const grade: Grade = i < 30 ? 5 : 6;
  const birthYear = (grade === 5 ? 2016 : 2015) - (i % 2);
  return {
    id: sampleId(2, i + 1),
    first_name,
    last_name: LAST[(i * 7 + 3) % LAST.length]!,
    birth_date: `${birthYear}-${String((i % 12) + 1).padStart(2, '0')}-15`,
    assignments_allowed: i % 9 !== 4,
    health_note: HEALTH_NOTES[i] ?? null,
    grade,
  };
});
