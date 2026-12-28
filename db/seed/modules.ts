import type { Subject } from '@tpr/shared';

/** The 2627 syllabus, in module order. */
export const MODULES: Record<Subject, { title: string; objectives: string[] }[]> = {
  math: [
    { title: 'Number Sense', objectives: ['Count between numbers', 'Tell ones, tens and hundreds apart', 'Compare two whole numbers'] },
    { title: 'Addition and Subtraction', objectives: ['Add and subtract through counting', 'Tell the minuend, subtrahend and addends apart', 'Use borrowing and carrying over'] },
    { title: 'Multiplication', objectives: ['See multiplication as repeated addition', 'Understand products', 'Multiply with 2-digit factors'] },
    { title: 'Division', objectives: ['Tell the dividend and divisor apart', 'See division as repeated subtraction', 'Understand remainders'] },
    { title: 'Order of Operations', objectives: ['Use the MDAS rule', 'Solve problems with two operations'] },
    { title: 'More Order of Operations', objectives: ['Add parentheses to MDAS', 'Solve problems with three operations'] },
    { title: 'Introduction to Fractions', objectives: ['Name the numerator and denominator', 'Simplify proper fractions'] },
    { title: 'Mixed and Improper Fractions', objectives: ['Change improper fractions to mixed, and back', 'Simplify improper fractions'] },
    { title: 'Addition and Subtraction of Fractions', objectives: ['Add and subtract all fraction types', 'Simplify sums and differences'] },
    { title: 'Multiplication and Division of Fractions', objectives: ['Multiply and divide all fraction types', 'Simplify products and quotients'] },
    { title: 'Order of Operations in Fractions', objectives: ['Apply the order of operations to fractions'] },
    { title: 'More Order of Operations in Fractions', objectives: ['Solve problems with at least four different fractions'] },
  ],
  english: [
    { title: 'Parts of Speech Part 1', objectives: ['Nouns and pronouns', 'Adjectives', 'Articles'] },
    { title: 'Parts of Speech Part 2', objectives: ['Verbs and simple tenses', 'Adverbs', 'Prepositions'] },
    { title: 'What Makes a Simple Sentence?', objectives: ['Phrase or sentence', 'Subject and predicate', 'Punctuation marks'] },
    { title: 'Basic Sentence Patterns', objectives: ['Recognize and use basic sentence patterns'] },
    { title: 'Subject-Verb Agreement', objectives: ['General rules', 'More specific cases'] },
    { title: 'Building Harder Sentences', objectives: ['Independent and dependent clauses', 'Conjunctions', 'Compound and complex sentences'] },
  ],
};
