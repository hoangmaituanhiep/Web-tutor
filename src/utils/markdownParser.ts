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

## Section: Multiple Choice [type: mcq]

1. Pronunciation
A) prop**e**rty
B) acc**e**ss
C) poss**e**ssion
D) Am**e**rican
Answer: A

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
> Early maritime navigators found longitude __3__ to calculate because pendulum clocks proved __4__ on rolling decks.

3. Blank (3) [limit: 1 word]
Answer: difficult / hard
Explanation: Maritime clocks struggled with ship motion.

4. Blank (4) [limit: 1 word]
Answer: unreliable

## Section: Urban Ecology [type: reading]
> Paragraph A: Dense native micro-forests planted with organic compost grow up to ten times faster than conventional parkland trees and reduce surrounding street temperatures by 4.2 degrees Celsius.
---
List of headings
**i**, Rapid canopy growth in compact urban plots
**ii**, Rising municipal maintenance budgets
---

5. Paragraph A -> ____
Answer: i / I

6. Dense micro-forests reduce street temperatures by up to 4.2 ______. [limit: 2 words]
Answer: degrees Celsius / degrees

## Section: Sentence Transformation [type: rewrite]
7. Original: "It was unnecessary for students to bring calculators."
Keyword: NEED
Starter: Students
Answer: Students did not need to bring calculators / Students needn't have brought calculators

## Section: Writing [type: writing]
8. Write a paragraph giving your opinion on urban micro-forests. [min: 120 words; max: 180 words]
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

function extractPromptMetadata(text: string): {
  cleaned: string;
  wordLimit?: number;
  wordLimitText?: string;
  minWords?: number;
  maxWords?: number;
  recommendedWords?: number;
} {
  let cleaned = text.trim();
  let wordLimit: number | undefined;
  let wordLimitText: string | undefined;
  let minWords: number | undefined;
  let maxWords: number | undefined;
  let recommendedWords: number | undefined;

  // [limit: 2 words]
  const limitMatch = /\[limit:\s*(\d+)\s*words?\]/i.exec(cleaned);
  if (limitMatch) {
    const limit = Number(limitMatch[1]);
    cleaned = cleaned.replace(limitMatch[0], '').trim();
    if (Number.isFinite(limit) && limit > 0) {
      wordLimit = limit;
      wordLimitText =
        limit === 1
          ? 'NO MORE THAN ONE WORD'
          : `NO MORE THAN ${limit} WORDS`;
    }
  }

  // [min: 70 words; max: 130 words] or [min: 70 words] or [max: 130 words]
  const rangeBlockRegex =
    /\[([^\]]*(?:\bmin\s*:\s*\d+|\bmax\s*:\s*\d+)[^\]]*)\]/i;
  const rangeBlockMatch = rangeBlockRegex.exec(cleaned);
  if (rangeBlockMatch) {
    const inner = rangeBlockMatch[1];
    const minMatch = /\bmin\s*:\s*(\d+)/i.exec(inner);
    const maxMatch = /\bmax\s*:\s*(\d+)/i.exec(inner);
    if (minMatch) {
      const val = Number(minMatch[1]);
      if (Number.isFinite(val) && val > 0) minWords = val;
    }
    if (maxMatch) {
      const val = Number(maxMatch[1]);
      if (Number.isFinite(val) && val > 0) maxWords = val;
    }
    cleaned = cleaned.replace(rangeBlockMatch[0], '').trim();
  }

  // Detect "about 100 words" hint in writing prompts when no explicit target exists
  const aboutMatch = /\babout\s+(\d+)\s+words?\b/i.exec(cleaned);
  if (aboutMatch) {
    const target = Number(aboutMatch[1]);
    if (Number.isFinite(target) && target > 0) {
      recommendedWords = target;
    }
  } else if (minWords && maxWords) {
    recommendedWords = Math.round((minWords + maxWords) / 2);
  }

  return {
    cleaned: cleaned.replace(/\s{2,}/g, ' ').trim(),
    wordLimit: wordLimit ?? maxWords,
    wordLimitText,
    minWords,
    maxWords,
    recommendedWords,
  };
}

function normalizePassageBlanks(passage: string): string {
  // Convert __1__, ___1___, or (1) into {{1}} used by StudentTestEngine
  return passage
    .replace(/_{2,}(\d+)_{2,}/g, '{{$1}}')
    .replace(/\((\d+)\)/g, '{{$1}}');
}

function cleanAnswerKeyVariants(raw: string): string {
  return raw
    .split('/')
    .map((part) =>
      part
        .trim()
        .replace(/^(?:Answer|Asnwer|Anwser|Ans)\s*:\s*/i, '')
        .trim()
    )
    .filter(Boolean)
    .join(' / ');
}

function extractRomanHeading(
  rawLine: string
): { numeral: string; label: string; optionText: string } | null {
  const match =
    /^(?:\*\*)?([ivx]+)(?:\*\*)?\s*[.,:)\-—]\s+(.+)$/i.exec(rawLine.trim());
  if (!match) return null;
  const numeral = match[1].toLowerCase();
  if (!/^(?:x{0,2}(?:ix|iv|v?i{0,3}))$/.test(numeral) || !numeral) {
    return null;
  }
  const label = match[2].trim();
  if (!label) return null;
  return {
    numeral,
    label,
    optionText: `${numeral} — ${label}`,
  };
}

export function parseMarkdownTest(markdown: string): ParsedMarkdownExam {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let suggestedTitle = 'Markdown Exam';
  const sections: ExamSection[] = [];
  const sectionHeadingsMap = new Map<string, string[]>();

  let currentSection: ExamSection | null = null;
  let currentDefaultQType: QuestionType = 'mcq';
  let currentQuestion: ExamQuestion | null = null;
  let passageLines: string[] = [];
  let tableBuffer: string[] = [];
  let inFenceBlock = false;
  let fenceLines: string[] = [];
  let inHeadingList = false;
  let headingBuffer: string[] = [];
  let hasAnswerKey = false;

  const appendToPassage = (rawBlock: string, withDivider = false) => {
    if (!currentSection) return;
    const normalized = normalizePassageBlanks(rawBlock.trim());
    if (!normalized) return;
    if (!currentSection.passageText) {
      currentSection.passageText = normalized;
    } else if (withDivider) {
      currentSection.passageText = `${currentSection.passageText}\n\n---\n\n${normalized}`;
    } else {
      currentSection.passageText = `${currentSection.passageText}\n\n${normalized}`;
    }
  };

  const flushPassage = () => {
    if (currentSection && passageLines.length > 0) {
      appendToPassage(passageLines.join('\n'), false);
      passageLines = [];
    }
  };

  const flushReferenceBlock = (blockLines: string[]) => {
    if (!currentSection || blockLines.length === 0) return;

    const extractedHeadings = blockLines
      .map((l) => extractRomanHeading(l))
      .filter((h): h is NonNullable<typeof h> => h !== null);

    const looksLikeHeadingList =
      extractedHeadings.length >= 2 ||
      (extractedHeadings.length >= 1 &&
        blockLines.some((l) => /list of headings|headings/i.test(l)));

    if (looksLikeHeadingList && extractedHeadings.length > 0) {
      sectionHeadingsMap.set(
        currentSection.id,
        extractedHeadings.map((h) => h.optionText)
      );
    }

    const formatted = blockLines
      .map((raw) => {
        const trimmed = raw.trim();
        const heading = extractRomanHeading(trimmed);
        if (heading) {
          return `**${heading.numeral}** — ${heading.label}`;
        }
        return trimmed;
      })
      .join('\n');

    appendToPassage(formatted, Boolean(currentSection.passageText));
  };

  const flushHeadingBuffer = () => {
    if (headingBuffer.length > 0) {
      flushReferenceBlock(headingBuffer);
      headingBuffer = [];
    }
    inHeadingList = false;
  };

  const flushFenceBlock = () => {
    if (fenceLines.length > 0) {
      flushReferenceBlock(fenceLines);
      fenceLines = [];
    }
    inFenceBlock = false;
  };

  const flushTableQuestion = () => {
    if (!currentSection || tableBuffer.length === 0) return;
    const rows: FormTableRow[] = [];
    let blankCounter = 1;
    const firstBlankNum = currentSection.questions.length + 1;

    tableBuffer.forEach((rawRow, rIdx) => {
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
        const blankMatch = /_{2,}(\d+)?_{2,}|\{\{(\d+)\}\}/.exec(cellText);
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

    // Attach parsed List of headings options onto Matching Headings prompts
    const sectionHeadings = sectionHeadingsMap.get(currentSection.id);
    if (
      sectionHeadings &&
      sectionHeadings.length > 0 &&
      (!q.options || q.options.length === 0) &&
      q.type !== 'writing' &&
      q.type !== 'sentence_rewrite' &&
      q.type !== 'form_table'
    ) {
      const keyVariants = (q.answerKey || '')
        .split('/')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean);
      const keyMatchesRomanHeading =
        keyVariants.length > 0 &&
        keyVariants.every((v) =>
          sectionHeadings.some((h) => h.toLowerCase().startsWith(`${v} —`))
        );
      const promptLooksLikeHeadingMatch =
        /->\s*_{2,}|\bparagraph\s+[a-z0-9]+\b|\bmatch(?:ing)?\s+heading/i.test(
          q.prompt
        );

      if (keyMatchesRomanHeading || promptLooksLikeHeadingMatch) {
        q.type = 'matching_headings';
        q.options = [...sectionHeadings];
        if (q.answerKey) {
          const matchedOption = sectionHeadings.find((h) => {
            const numeral = h.split(' — ')[0].trim().toLowerCase();
            return keyVariants.includes(numeral);
          });
          if (matchedOption) {
            q.answerKey = matchedOption;
          }
        }
      }
    }

    if (q.answerKey && q.answerKey.trim().length > 0) {
      hasAnswerKey = true;
    }

    // If question has no options and isn't rewrite/form_table/writing/matching_headings, make it gap_fill
    if (
      (!q.options || q.options.length === 0) &&
      q.type !== 'sentence_rewrite' &&
      q.type !== 'form_table' &&
      q.type !== 'writing' &&
      q.type !== 'matching_headings'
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
      if (inHeadingList) {
        flushHeadingBuffer();
      }
      continue;
    }

    // H1 Title
    if (/^#\s+/.test(line) && !/^##/.test(line)) {
      suggestedTitle = line.replace(/^#\s+/, '').trim();
      continue;
    }

    // H2 Section: ## Section: Name [type: reading]
    if (/^##\s+/.test(line)) {
      if (inFenceBlock) flushFenceBlock();
      if (inHeadingList) flushHeadingBuffer();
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

    // Fence delimiter (---) for List of headings or Summary completion blocks
    if (/^-{3,}$/.test(line)) {
      ensureSection();
      finalizeQuestion(currentQuestion);
      currentQuestion = null;
      flushPassage();
      flushTableQuestion();
      if (inHeadingList) flushHeadingBuffer();

      if (!inFenceBlock) {
        inFenceBlock = true;
        fenceLines = [];
      } else {
        flushFenceBlock();
      }
      continue;
    }

    // If inside an unclosed fence block and we encounter a numbered question, flush the block first
    if (inFenceBlock) {
      if (/^\d+\.\s+(.+)$/.test(line)) {
        flushFenceBlock();
      } else {
        fenceLines.push(line);
        continue;
      }
    }

    // Standalone "List of headings" block (without --- fence)
    if (
      !currentQuestion &&
      /^list of headings\s*:?$/i.test(line)
    ) {
      ensureSection();
      flushPassage();
      inHeadingList = true;
      headingBuffer = [line];
      continue;
    }

    if (inHeadingList) {
      if (extractRomanHeading(line)) {
        headingBuffer.push(line);
        continue;
      } else {
        flushHeadingBuffer();
      }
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
      const meta = extractPromptMetadata(qMatch[2]);

      currentQuestion = {
        id: `q-md-${Date.now()}-${qNum}-${Math.random().toString(36).slice(2, 5)}`,
        number: qNum,
        type: currentDefaultQType,
        prompt: meta.cleaned,
        wordLimit: meta.wordLimit,
        wordLimitText: meta.wordLimitText,
        minWords: meta.minWords,
        recommendedWords: meta.recommendedWords,
        options: [],
        points:
          currentDefaultQType === 'sentence_rewrite'
            ? 2
            : currentDefaultQType === 'writing'
              ? 9
              : 1,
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

    // Answer (tolerant of common typos: Asnwer / Anwser / Ans)
    const ansMatch = /^(?:Answer|Asnwer|Anwser|Ans)\s*:\s*(.+)$/i.exec(line);
    if (ansMatch && currentQuestion) {
      currentQuestion.answerKey = cleanAnswerKeyVariants(ansMatch[1]);
      if (currentQuestion.answerKey) {
        hasAnswerKey = true;
      }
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

    // Explanation (tolerant of Explaination)
    const expMatch = /^(?:Explanation|Explaination)\s*:\s*(.+)$/i.exec(line);
    if (expMatch && currentQuestion) {
      currentQuestion.explanation = expMatch[1].trim();
      continue;
    }

    // TargetWords / MinWords / MaxWords: ...
    const minWordsMatch = /^(?:TargetWords|MinWords):\s*(\d+)/i.exec(line);
    if (minWordsMatch && currentQuestion) {
      const target = Number(minWordsMatch[1]);
      if (Number.isFinite(target) && target > 0) {
        currentQuestion.recommendedWords =
          currentQuestion.recommendedWords ?? target;
        currentQuestion.minWords = target;
      }
      continue;
    }

    const maxWordsMatch = /^MaxWords:\s*(\d+)/i.exec(line);
    if (maxWordsMatch && currentQuestion) {
      const limit = Number(maxWordsMatch[1]);
      if (Number.isFinite(limit) && limit > 0) {
        currentQuestion.wordLimit = limit;
      }
      continue;
    }

    // Continuation line on active question prompt (preserves line break for dialogues)
    if (currentQuestion) {
      const meta = extractPromptMetadata(line);
      currentQuestion.prompt = meta.cleaned
        ? `${currentQuestion.prompt}\n${meta.cleaned}`.trim()
        : currentQuestion.prompt;
      if (meta.wordLimit) {
        currentQuestion.wordLimit = meta.wordLimit;
      }
      if (meta.wordLimitText) {
        currentQuestion.wordLimitText = meta.wordLimitText;
      }
      if (meta.minWords) {
        currentQuestion.minWords = meta.minWords;
      }
      if (meta.recommendedWords && !currentQuestion.recommendedWords) {
        currentQuestion.recommendedWords = meta.recommendedWords;
      }
    }
  }

  if (inFenceBlock) flushFenceBlock();
  if (inHeadingList) flushHeadingBuffer();
  finalizeQuestion(currentQuestion);
  flushPassage();
  flushTableQuestion();

  // Downgrade cloze/reading sections with no passage text to single-column focused layout
  for (const sec of sections) {
    const hasPassage = Boolean(sec.passageText && sec.passageText.trim());
    if (!hasPassage && (sec.layoutType === 'cloze' || sec.layoutType === 'reading')) {
      sec.layoutType = 'focused';
      sec.passageTitle = undefined;
      sec.instructions = 'Answer all items.';
      sec.questions = sec.questions.map((q) =>
        q.type === 'cloze_mcq' ? { ...q, type: 'mcq' } : q
      );
    }
  }

  return {
    suggestedTitle,
    hasAnswerKey,
    sections,
  };
}
