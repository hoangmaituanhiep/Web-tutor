import type {
  ExamQuestion,
  ExamSection,
  FormTableRow,
  QuestionType,
  SectionLayoutType,
} from '../types/exam';

export interface ParsedMarkdownExam {
  suggestedTitle: string;
  hasAnswerKey: boolean;
  sections: ExamSection[];
}

export const MARKDOWN_TEMPLATE = `# Academic English & IELTS Practice

## Section: Listening Notes [type: listening]
1. Membership deposit amount [limit: 2 words]
Answer: 15 / fifteen

2. Main desk location
A) North entrance
B) Ground reception
C) Second floor
D) Garden annex
Answer: B

## Section: Cloze Passage [type: cloze]
> Early maritime navigators found longitude ___1___ to calculate because pendulum clocks proved ___2___ on rolling decks.

3. Blank (1)
A) formidable
B) trivial
C) effortless
D) brief
Answer: A

4. Blank (2)
A) steady
B) unreliable
C) precise
D) silent
Answer: B

## Section: Urban Ecology [type: reading]
> Paragraph A: Dense native micro-forests planted with organic compost grow up to ten times faster than conventional parkland trees and reduce surrounding street temperatures by 4.2 degrees Celsius.

5. Micro-forests grow slower than conventional parkland trees.
A) TRUE
B) FALSE
C) NOT GIVEN
Answer: B

6. Dense micro-forests reduce street temperatures by up to 4.2 ______. [limit: 2 words]
Answer: degrees Celsius / degrees

## Section: Sentence Transformation [type: rewrite]
7. Original: "It was unnecessary for students to bring calculators."
Keyword: NEED
Starter: Students
Answer: Students did not need to bring calculators / Students needn't have brought calculators
`;

function mapSectionType(rawType: string): {
  layoutType: SectionLayoutType;
  defaultQuestionType: QuestionType;
} {
  const normalized = rawType.trim().toLowerCase();
  if (normalized === 'listening') {
    return { layoutType: 'listening', defaultQuestionType: 'gap_fill' };
  }
  if (normalized === 'reading') {
    return { layoutType: 'reading', defaultQuestionType: 'mcq' };
  }
  if (normalized === 'cloze') {
    return { layoutType: 'cloze', defaultQuestionType: 'cloze_mcq' };
  }
  if (normalized === 'rewrite') {
    return { layoutType: 'focused', defaultQuestionType: 'sentence_rewrite' };
  }
  if (normalized === 'writing') {
    return { layoutType: 'writing', defaultQuestionType: 'writing' };
  }
  return { layoutType: 'focused', defaultQuestionType: 'mcq' };
}

function extractWordLimit(text: string): {
  cleaned: string;
  wordLimit?: number;
  wordLimitText?: string;
} {
  const match = /\[limit:\s*(\d+)\s*words?\]/i.exec(text);
  if (!match) return { cleaned: text.trim() };
  const limit = Number(match[1]);
  const cleaned = text.replace(match[0], '').trim();
  return {
    cleaned,
    wordLimit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
    wordLimitText:
      limit === 1
        ? 'NO MORE THAN ONE WORD'
        : `NO MORE THAN ${limit} WORDS`,
  };
}

function normalizePassageBlanks(passage: string): string {
  // Convert ___1___ or (1) into {{1}} used by StudentTestEngine
  return passage
    .replace(/___(\d+)___/g, '{{$1}}')
    .replace(/\((\d+)\)/g, '{{$1}}');
}

export function parseMarkdownTest(markdown: string): ParsedMarkdownExam {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let suggestedTitle = 'Markdown Exam';
  const sections: ExamSection[] = [];
  let currentSection: ExamSection | null = null;
  let currentDefaultQType: QuestionType = 'mcq';
  let currentQuestion: ExamQuestion | null = null;
  let passageLines: string[] = [];
  let tableBuffer: string[] = [];
  let hasAnswerKey = false;

  const flushPassage = () => {
    if (currentSection && passageLines.length > 0) {
      const joined = normalizePassageBlanks(passageLines.join('\n').trim());
      currentSection.passageText = currentSection.passageText
        ? `${currentSection.passageText}\n\n${joined}`
        : joined;
      passageLines = [];
    }
  };

  const flushTableQuestion = () => {
    if (!currentSection || tableBuffer.length === 0) return;
    const rows: FormTableRow[] = [];
    let blankCounter = 1;
    let firstBlankNum = currentSection.questions.length + 1;

    tableBuffer.forEach((rawRow, rIdx) => {
      // Skip markdown separator row |---|---|
      if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(rawRow.trim())) {
        return;
      }
      const rawCells = rawRow
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());

      const isHeader = rIdx === 0;
      const cells = rawCells.map((cellText) => {
        if (isHeader) {
          return { text: cellText, isHeader: true };
        }
        const blankMatch = /___(\d+)?___|\{\{(\d+)\}\}/.exec(cellText);
        if (blankMatch) {
          const bId = `md_blank_${Date.now()}_${blankCounter++}`;
          const bNum = Number(blankMatch[1] || blankMatch[2] || firstBlankNum);
          const replaced = cellText.replace(blankMatch[0], `{{${bId}}}`);
          return {
            text: replaced,
            blankId: bId,
            blankNumber: bNum,
            answerKey: '',
            wordLimit: 2,
          };
        }
        return { text: cellText };
      });
      rows.push({ cells });
    });

    if (rows.length > 0) {
      currentSection.questions.push({
        id: `q-md-tbl-${Date.now()}-${currentSection.questions.length}`,
        number: firstBlankNum,
        type: 'form_table',
        prompt: 'Complete the table below.',
        wordLimit: 2,
        wordLimitText: 'NO MORE THAN TWO WORDS AND/OR A NUMBER',
        tableRows: rows,
        points: 1,
      });
    }
    tableBuffer = [];
  };

  const finalizeQuestion = (q: ExamQuestion | null) => {
    if (!q || !currentSection) return;
    // Detect TFNG / YNNG from options
    if (q.options && q.options.length === 3) {
      const upper = q.options.map((o) => o.trim().toUpperCase());
      if (
        upper.includes('TRUE') &&
        upper.includes('FALSE') &&
        upper.includes('NOT GIVEN')
      ) {
        q.type = 'tfng';
      } else if (
        upper.includes('YES') &&
        upper.includes('NO') &&
        upper.includes('NOT GIVEN')
      ) {
        q.type = 'ynng';
      }
    }

    // Resolve letter answer key (e.g. "Answer: B") to actual option text
    if (q.options && q.options.length > 0 && q.answerKey) {
      const trimmedKey = q.answerKey.trim();
      if (/^[A-Za-z]$/.test(trimmedKey)) {
        const idx = trimmedKey.toUpperCase().charCodeAt(0) - 65;
        if (idx >= 0 && idx < q.options.length) {
          q.answerKey = q.options[idx];
        }
      }
    }

    if (q.answerKey && q.answerKey.trim().length > 0) {
      hasAnswerKey = true;
    }

    // If question has no options and isn't rewrite/form_table/writing, make it gap_fill
    if (
      (!q.options || q.options.length === 0) &&
      q.type !== 'sentence_rewrite' &&
      q.type !== 'form_table' &&
      q.type !== 'writing'
    ) {
      q.type = 'gap_fill';
    }

    currentSection.questions.push(q);
  };

  const ensureSection = () => {
    if (!currentSection) {
      currentSection = {
        id: `sec-md-${Date.now()}-${sections.length + 1}`,
        title: `Section ${sections.length + 1}`,
        instructions: 'Answer the questions below.',
        layoutType: 'focused',
        questions: [],
      };
      sections.push(currentSection);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushTableQuestion();
      continue;
    }

    // H1 Title
    if (/^#\s+/.test(line) && !/^##/.test(line)) {
      suggestedTitle = line.replace(/^#\s+/, '').trim();
      continue;
    }

    // H2 Section: ## Section: Name [type: reading]
    if (/^##\s+/.test(line)) {
      finalizeQuestion(currentQuestion);
      currentQuestion = null;
      flushPassage();
      flushTableQuestion();

      let headerBody = line.replace(/^##\s+/, '').replace(/^Section:\s*/i, '');
      let typeSpec = 'mcq';
      const typeMatch = /\[type:\s*([a-z_]+)\]/i.exec(headerBody);
      if (typeMatch) {
        typeSpec = typeMatch[1];
        headerBody = headerBody.replace(typeMatch[0], '').trim();
      }
      const mapped = mapSectionType(typeSpec);
      currentDefaultQType = mapped.defaultQuestionType;

      currentSection = {
        id: `sec-md-${Date.now()}-${sections.length + 1}`,
        title: headerBody || `Section ${sections.length + 1}`,
        instructions:
          mapped.layoutType === 'listening'
            ? 'Listen and answer.'
            : mapped.layoutType === 'reading' || mapped.layoutType === 'cloze'
              ? 'Read and answer.'
              : mapped.layoutType === 'writing'
                ? 'Read the writing prompt carefully and write your response.'
                : 'Answer all items.',
        layoutType: mapped.layoutType,
        passageTitle:
          mapped.layoutType === 'reading' || mapped.layoutType === 'cloze'
            ? headerBody
            : undefined,
        questions: [],
      };
      sections.push(currentSection);
      continue;
    }

    // Markdown table row
    if (line.startsWith('|') && line.endsWith('|')) {
      ensureSection();
      finalizeQuestion(currentQuestion);
      currentQuestion = null;
      tableBuffer.push(line);
      continue;
    } else {
      flushTableQuestion();
    }

    // Blockquote passage line
    if (line.startsWith('>')) {
      ensureSection();
      finalizeQuestion(currentQuestion);
      currentQuestion = null;
      passageLines.push(line.replace(/^>\s?/, ''));
      continue;
    } else if (passageLines.length > 0) {
      flushPassage();
    }

    // Numbered question: 1. Question text
    const qMatch = /^(\d+)\.\s+(.+)$/.exec(line);
    if (qMatch) {
      ensureSection();
      finalizeQuestion(currentQuestion);
      const qNum = Number(qMatch[1]);
      const { cleaned, wordLimit, wordLimitText } = extractWordLimit(qMatch[2]);

      currentQuestion = {
        id: `q-md-${Date.now()}-${qNum}-${Math.random().toString(36).slice(2, 5)}`,
        number: qNum,
        type: currentDefaultQType,
        prompt: cleaned,
        wordLimit,
        wordLimitText,
        options: [],
        points: currentDefaultQType === 'sentence_rewrite' ? 2 : 1,
      };
      continue;
    }

    // Option: A) text or A. text
    const optMatch = /^([A-H])[).]\s+(.+)$/.exec(line);
    if (optMatch && currentQuestion) {
      currentQuestion.options = currentQuestion.options || [];
      currentQuestion.options.push(optMatch[2].trim());
      if (
        currentQuestion.type !== 'cloze_mcq' &&
        currentQuestion.type !== 'map_labeling'
      ) {
        currentQuestion.type = 'mcq';
      }
      continue;
    }

    // Answer: ...
    const ansMatch = /^Answer:\s*(.+)$/i.exec(line);
    if (ansMatch && currentQuestion) {
      currentQuestion.answerKey = ansMatch[1].trim();
      hasAnswerKey = true;
      continue;
    }

    // Keyword: ...
    const kwMatch = /^Keyword:\s*(.+)$/i.exec(line);
    if (kwMatch && currentQuestion) {
      currentQuestion.rewriteKeyword = kwMatch[1].trim();
      currentQuestion.type = 'sentence_rewrite';
      currentQuestion.points = 2;
      continue;
    }

    // Starter: ...
    const stMatch = /^Starter:\s*(.+)$/i.exec(line);
    if (stMatch && currentQuestion) {
      currentQuestion.rewriteStarter = stMatch[1].trim();
      currentQuestion.type = 'sentence_rewrite';
      currentQuestion.points = 2;
      continue;
    }

    // Explanation: ...
    const expMatch = /^Explanation:\s*(.+)$/i.exec(line);
    if (expMatch && currentQuestion) {
      currentQuestion.explanation = expMatch[1].trim();
      continue;
    }

    // TargetWords / MinWords: ...
    const minWordsMatch = /^(?:TargetWords|MinWords):\s*(\d+)/i.exec(line);
    if (minWordsMatch && currentQuestion) {
      const target = Number(minWordsMatch[1]);
      if (Number.isFinite(target) && target > 0) {
        currentQuestion.recommendedWords = target;
        currentQuestion.minWords = target;
      }
      continue;
    }

    // Continuation line on active question prompt
    if (currentQuestion) {
      const { cleaned, wordLimit, wordLimitText } = extractWordLimit(line);
      currentQuestion.prompt = `${currentQuestion.prompt} ${cleaned}`.trim();
      if (wordLimit) {
        currentQuestion.wordLimit = wordLimit;
        currentQuestion.wordLimitText = wordLimitText;
      }
    }
  }

  finalizeQuestion(currentQuestion);
  flushPassage();
  flushTableQuestion();

  return {
    suggestedTitle,
    hasAnswerKey,
    sections,
  };
}
