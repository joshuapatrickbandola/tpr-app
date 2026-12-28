import type { Subject } from '@tpr/shared';

export interface FormOptions {
  question: 'activity' | 'difficulty' | 'helped' | 'mood' | 'intervention' | 'follow_up';
  subject?: Subject;
  labels: string[];
}

/** Choices that clear the others in their question. */
export const EXCLUSIVE = ['Nothing in particular', 'None needed'];

/** Turned off when a family doesn't allow assignments. */
export const NEEDS_ASSIGNMENTS = 'Take-home practice';

export const FORM_OPTIONS: FormOptions[] = [
  {
    question: 'activity',
    labels: ['Rapport-building', 'Refresher', 'Lesson proper', 'Worksheet', 'Play-based activity'],
  },
  {
    question: 'difficulty',
    subject: 'math',
    labels: [
      'Understanding the instructions',
      'Basic number facts',
      'Following the steps',
      'Word problems',
      'Remembering past lessons',
      'Staying focused',
      'Nothing in particular',
    ],
  },
  {
    question: 'difficulty',
    subject: 'english',
    labels: [
      'Understanding the instructions',
      'Reading the text',
      'Vocabulary',
      'Grammar rules',
      'Writing their own sentences',
      'Remembering past lessons',
      'Staying focused',
      'Nothing in particular',
    ],
  },
  {
    question: 'helped',
    labels: [
      'Pictures or objects',
      'Step-by-step examples',
      'Explaining in Filipino',
      'Games',
      'Working with a groupmate',
      'One-on-one time',
      'Praise and encouragement',
    ],
  },
  { question: 'mood', labels: ['Eager', 'Calm', 'Shy or quiet', 'Tired', 'Distracted', 'Frustrated', 'Upset'] },
  {
    question: 'intervention',
    labels: [
      'Re-teach with visuals',
      'More guided practice',
      'Slower pacing',
      'Short tasks with breaks',
      'One-on-one support',
      'Take-home practice',
      'None needed',
    ],
  },
  {
    question: 'follow_up',
    labels: [
      'Often late or absent',
      'Needs learning materials',
      'Health or comfort concern',
      'Conflict with a groupmate',
      'Contact the parent',
    ],
  },
];
