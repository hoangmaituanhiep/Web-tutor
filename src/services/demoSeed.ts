import type { ExamTest, Submission } from '../types/exam';
import {
  generateDemoIeltsAudioBlob,
  getMediaBlobFromIndexedDb,
  saveMediaToIndexedDb,
} from './mediaStore';

export const DEMO_MAP_IMAGE_PATH =
  '/src/assets/images/ielts_campus_map_1796558977732.jpg';

export async function ensureDemoAudioSeeded(): Promise<void> {
  const key = 'demo-audio-ielts-part1';
  const existing = await getMediaBlobFromIndexedDb(key);
  if (existing) return;
  const blob = generateDemoIeltsAudioBlob(24);
  await saveMediaToIndexedDb(key, blob);
}

export function createDemoTests(): ExamTest[] {
  const now = new Date('2026-12-05T09:00:00Z').toISOString();

  const ieltsMixedTest: ExamTest = {
    id: 'demo-ielts-academic-01',
    teacherId: 'demo-teacher-01',
    teacherName: 'Dr. Eleanor Vance',
    title: 'IELTS Academic Diagnostic: Library Listening & Urban Ecology Reading',
    category: 'Mixed',
    timerMinutes: 25,
    maxScale: 9.0,
    ieltsHalfBandRounding: true,
    listeningMode: 'practice',
    revealAnswersOnSubmit: true,
    hasAnswerKey: true,
    screenMonitor: {
      enabled: false,
      requireFullscreen: false,
      maxViolations: 3,
    },
    audioTracks: [
      {
        id: 'track-part-1',
        label: 'Part 1 — University Community Library Orientation',
        indexedDbKey: 'demo-audio-ielts-part1',
        fileName: 'library-orientation-part1.wav',
        mimeType: 'audio/wav',
        durationSeconds: 24,
      },
    ],
    images: [
      {
        id: 'img-library-map',
        label: 'University Community Library Ground Floor Plan',
        url: DEMO_MAP_IMAGE_PATH,
        fileName: 'library-floor-plan.jpg',
        mimeType: 'image/jpeg',
      },
    ],
    sections: [
      {
        id: 'sec-listening-1',
        title: 'Part 1: Library Orientation & Floor Plan',
        instructions:
          'Listen carefully to the audio track and complete the notes and map labels below. Follow the stated word limits.',
        layoutType: 'listening',
        audioTrackId: 'track-part-1',
        audioStartTime: 0,
        audioTranscript:
          '[00:00] Librarian: Welcome to the University Community Library. Registration takes place at the Reception Desk for a refundable deposit of fifteen pounds (£15). [00:06] Please note that the Digital Media Archive is located in Room A, directly behind the Cafe. [00:12] Quiet Study Pods are in Room C, next to the Reading Room.',
        questions: [
          {
            id: 'q-listen-form',
            number: 1,
            type: 'form_table',
            prompt:
              'Complete the membership registration form. Write ONE WORD AND/OR A NUMBER for each answer.',
            wordLimit: 2,
            wordLimitText: 'NO MORE THAN TWO WORDS AND/OR A NUMBER',
            points: 1,
            explanation:
              'Acceptable answers support standard numeric or word variants such as 15 / fifteen.',
            tableRows: [
              {
                cells: [
                  { text: 'Facility Item', isHeader: true },
                  { text: 'Details & Requirements', isHeader: true },
                ],
              },
              {
                cells: [
                  { text: 'Membership Deposit' },
                  {
                    text: 'Refundable fee of £ {{blank_1}} upon returning card',
                    blankId: 'blank_1',
                    blankNumber: 1,
                    answerKey: '15 / fifteen',
                    wordLimit: 2,
                  },
                ],
              },
              {
                cells: [
                  { text: 'Late Evening Access' },
                  {
                    text: 'Open until {{blank_2}} on Thursdays',
                    blankId: 'blank_2',
                    blankNumber: 2,
                    answerKey: '9 pm / 9pm / 21:00 / nine pm',
                    wordLimit: 2,
                  },
                ],
              },
              {
                cells: [
                  { text: 'Primary Desk Colour' },
                  {
                    text: 'Collect passes at the {{blank_3}} desk',
                    blankId: 'blank_3',
                    blankNumber: 3,
                    answerKey: 'reception / front',
                    wordLimit: 1,
                  },
                ],
              },
            ],
          },
          {
            id: 'q-listen-map-1',
            number: 4,
            type: 'map_labeling',
            prompt:
              'Where is the Digital Media Archive located on the Ground Floor Plan?',
            imageId: 'img-library-map',
            options: ['Room A', 'Room B', 'Room C', 'Room D'],
            answerKey: 'Room A',
            explanation:
              'Room A sits directly north of the Cafe on the left corridor.',
            points: 1,
          },
          {
            id: 'q-listen-mcq-1',
            number: 5,
            type: 'mcq',
            prompt:
              'What must first-time borrowers present when activating their borrowing privileges?',
            options: [
              'A printed utility bill or tenancy agreement',
              'A valid student photo ID card',
              'A signed letter from their faculty advisor',
              'Two passport-sized photographs',
            ],
            answerKey: 'A valid student photo ID card',
            explanation:
              'Only an active student photo ID is required at the reception desk.',
            points: 1,
          },
        ],
      },
      {
        id: 'sec-reading-1',
        title: 'Part 2: Urban Canopy & Microclimate Cooling',
        instructions:
          'Read the passage on the left and answer Questions 6–9 on the right. Use the text highlighter to mark key evidence.',
        layoutType: 'reading',
        passageTitle: 'Rewilding Concrete: How Urban Micro-Forests Cool Cities',
        passageText:
          'Paragraph A: Across dense metropolitan centres, asphalt roads and dark rooftops absorb solar radiation throughout the afternoon and release it slowly after dusk—a phenomenon known as the urban heat island effect. Conventional street-tree planting programmes often struggle in compacted soil, where fewer than half of newly planted saplings survive beyond five years.\n\nParagraph B: In response, municipal planners in Europe and East Asia have adapted the Miyawaki method, cultivating dense, multi-layered pockets of native woodland on plots as small as a single tennis court. By enriching the subsoil with organic compost and planting three to five saplings per square metre, these micro-forests compete upward for sunlight, accelerating vertical growth up to ten times faster than standard parkland plantations.\n\nParagraph C: Thermal imaging studies conducted across twelve districts revealed that mature micro-forests lowered surrounding surface temperatures by up to 4.2 degrees Celsius compared with adjacent paved squares. Beyond thermal comfort, the dense leaf litter acts as a permeable sponge during intense summer cloudbursts, diverting stormwater away from overburdened municipal drains.',
        questions: [
          {
            id: 'q-read-heading',
            number: 6,
            type: 'matching_headings',
            prompt: 'Choose the best heading for Paragraph B.',
            options: [
              'i. Measuring surface heat through satellite optics',
              'ii. Accelerating native growth through dense planting',
              'iii. Why solitary street saplings fail in compacted earth',
              'iv. Municipal drainage budgets under strain',
            ],
            answerKey: 'ii. Accelerating native growth through dense planting',
            explanation:
              'Paragraph B explains the Miyawaki method and how dense native planting speeds vertical growth.',
            points: 1,
          },
          {
            id: 'q-read-tfng',
            number: 7,
            type: 'tfng',
            prompt:
              'More than fifty percent of saplings in traditional street-tree programmes survive past their fifth year.',
            options: ['TRUE', 'FALSE', 'NOT GIVEN'],
            answerKey: 'FALSE',
            explanation:
              'Paragraph A states that fewer than half of newly planted saplings survive beyond five years.',
            points: 1,
          },
          {
            id: 'q-read-ynng',
            number: 8,
            type: 'ynng',
            prompt:
              'Micro-forests should completely replace traditional municipal parks in every major city.',
            options: ['YES', 'NO', 'NOT GIVEN'],
            answerKey: 'NOT GIVEN',
            explanation:
              'The passage compares growth rates and cooling effects, without claiming parks should be replaced everywhere.',
            points: 1,
          },
          {
            id: 'q-read-gap',
            number: 9,
            type: 'gap_fill',
            prompt:
              'During heavy summer rainfall, the thick layer of fallen leaves behaves like a permeable ______, reducing strain on city drains.',
            wordLimit: 2,
            wordLimitText: 'NO MORE THAN TWO WORDS',
            answerKey: 'sponge',
            explanation:
              'Paragraph C explicitly notes: "the dense leaf litter acts as a permeable sponge".',
            points: 1,
          },
        ],
      },
    ],
    published: true,
    createdAt: now,
    updatedAt: now,
  };

  const englishClozeTest: ExamTest = {
    id: 'demo-english-cloze-02',
    teacherId: 'demo-teacher-01',
    teacherName: 'Dr. Eleanor Vance',
    title: 'Upper-Intermediate Academic English: Cloze & Sentence Transformation',
    category: 'General English',
    timerMinutes: 15,
    maxScale: 10,
    ieltsHalfBandRounding: false,
    listeningMode: 'practice',
    revealAnswersOnSubmit: true,
    hasAnswerKey: true,
    screenMonitor: {
      enabled: true,
      requireFullscreen: false,
      maxViolations: 3,
    },
    audioTracks: [],
    images: [],
    sections: [
      {
        id: 'sec-cloze-1',
        title: 'Section A: Academic Cloze Passage',
        instructions:
          'Read the passage and select the option (A, B, C, or D) that best fits each numbered blank.',
        layoutType: 'cloze',
        passageTitle: 'The Precision of Mechanical Timekeeping',
        passageText:
          'Before the eighteenth century, mariners could determine their latitude by observing the altitude of the sun or Polaris, yet calculating longitude at sea remained a {{1}} challenge. Because the Earth rotates fifteen degrees every hour, knowing the exact time at a reference port was essential. Early pendulum clocks, however, proved {{2}} on rolling ship decks due to changes in gravity, humidity, and motion. It was John Harrison, a self-taught carpenter, who {{3}} engineered a temperature-compensated marine chronometer capable of keeping accurate time across oceanic voyages.',
        questions: [
          {
            id: 'q-cloze-1',
            number: 1,
            type: 'cloze_mcq',
            prompt: 'Blank (1)',
            options: ['formidable', 'negligible', 'redundant', 'frivolous'],
            answerKey: 'formidable',
            explanation:
              '"Formidable challenge" accurately reflects the longstanding difficulty of sea navigation.',
            points: 1,
          },
          {
            id: 'q-cloze-2',
            number: 2,
            type: 'cloze_mcq',
            prompt: 'Blank (2)',
            options: ['unreliable', 'indispensable', 'unanimous', 'lucrative'],
            answerKey: 'unreliable',
            explanation:
              'Pendulum clocks lost accuracy at sea, making them unreliable.',
            points: 1,
          },
          {
            id: 'q-cloze-3',
            number: 3,
            type: 'cloze_mcq',
            prompt: 'Blank (3)',
            options: ['ultimately', 'reluctantly', 'scarcely', 'passively'],
            answerKey: 'ultimately',
            explanation:
              '"Ultimately engineered" conveys the eventual breakthrough after years of effort.',
            points: 1,
          },
        ],
      },
      {
        id: 'sec-rewrite-1',
        title: 'Section B: Sentence Rewriting',
        instructions:
          'Complete the second sentence so that it has a similar meaning to the first sentence, using the word given where provided.',
        layoutType: 'focused',
        questions: [
          {
            id: 'q-rewrite-1',
            number: 4,
            type: 'sentence_rewrite',
            prompt:
              'Original: "It was unnecessary for the candidates to bring their own dictionaries to the exam hall."',
            rewriteKeyword: 'NEED',
            rewriteStarter: 'The candidates',
            answerKey:
              'The candidates did not need to bring their own dictionaries to the exam hall / The candidates needn\'t have brought their own dictionaries to the exam hall',
            explanation:
              'Expresses lack of necessity in the past using "did not need to" or "needn\'t have".',
            points: 2,
          },
          {
            id: 'q-rewrite-2',
            number: 5,
            type: 'sentence_rewrite',
            prompt:
              'Original: "Although the archive was undergoing renovation, researchers could still request digital scans."',
            rewriteKeyword: 'DESPITE',
            rewriteStarter: 'Despite',
            answerKey:
              'Despite the archive undergoing renovation, researchers could still request digital scans / Despite the renovation of the archive, researchers could still request digital scans',
            explanation:
              'Uses "Despite + noun phrase / gerund" to express concession.',
            points: 2,
          },
        ],
      },
    ],
    published: true,
    createdAt: now,
    updatedAt: now,
  };

  return [ieltsMixedTest, englishClozeTest];
}

export function createDemoSubmissions(): Submission[] {
  return [
    {
      id: 'sub-demo-01',
      testId: 'demo-english-cloze-02',
      testTitle: 'Upper-Intermediate Academic English: Cloze & Sentence Transformation',
      studentId: 'demo-student-01',
      studentName: 'Maya Lin',
      studentEmail: 'maya.lin@student.edu',
      answers: {
        'q-cloze-1': 'formidable',
        'q-cloze-2': 'unreliable',
        'q-cloze-3': 'ultimately',
        'q-rewrite-1':
          "The candidates didn't need to bring their own dictionaries to the exam hall.",
        'q-rewrite-2':
          'Despite the renovation taking place in the archive, researchers could still request digital scans.',
      },
      flaggedIds: ['q-rewrite-2'],
      highlights: [],
      results: [
        {
          questionId: 'q-cloze-1',
          label: 'Q1',
          prompt: 'Blank (1)',
          questionType: 'cloze_mcq',
          studentAnswer: 'formidable',
          expectedAnswer: 'formidable',
          status: 'correct',
          earnedPoints: 1,
          maxPoints: 1,
        },
        {
          questionId: 'q-cloze-2',
          label: 'Q2',
          prompt: 'Blank (2)',
          questionType: 'cloze_mcq',
          studentAnswer: 'unreliable',
          expectedAnswer: 'unreliable',
          status: 'correct',
          earnedPoints: 1,
          maxPoints: 1,
        },
        {
          questionId: 'q-cloze-3',
          label: 'Q3',
          prompt: 'Blank (3)',
          questionType: 'cloze_mcq',
          studentAnswer: 'ultimately',
          expectedAnswer: 'ultimately',
          status: 'correct',
          earnedPoints: 1,
          maxPoints: 1,
        },
        {
          questionId: 'q-rewrite-1',
          label: 'Q4',
          prompt:
            'Original: "It was unnecessary for the candidates to bring their own dictionaries to the exam hall."',
          questionType: 'sentence_rewrite',
          studentAnswer:
            "The candidates didn't need to bring their own dictionaries to the exam hall.",
          expectedAnswer:
            "The candidates did not need to bring their own dictionaries to the exam hall / The candidates needn't have brought their own dictionaries to the exam hall",
          status: 'pending',
          earnedPoints: 0,
          maxPoints: 2,
        },
        {
          questionId: 'q-rewrite-2',
          label: 'Q5',
          prompt:
            'Original: "Although the archive was undergoing renovation, researchers could still request digital scans."',
          questionType: 'sentence_rewrite',
          studentAnswer:
            'Despite the renovation taking place in the archive, researchers could still request digital scans.',
          expectedAnswer:
            'Despite the archive undergoing renovation, researchers could still request digital scans / Despite the renovation of the archive, researchers could still request digital scans',
          status: 'pending',
          earnedPoints: 0,
          maxPoints: 2,
        },
      ],
      rawScore: 3,
      totalPoints: 7,
      scaledScore: 4.29,
      maxScale: 10,
      ieltsHalfBandRounding: false,
      gradingStatus: 'pending_review',
      elapsedSeconds: 412,
      violationCount: 1,
      violations: [
        {
          type: 'tab_switch',
          timestamp: new Date('2026-12-05T14:18:10Z').toISOString(),
          awayMs: 2400,
        },
      ],
      submittedAt: new Date('2026-12-05T14:22:00Z').toISOString(),
    },
  ];
}
