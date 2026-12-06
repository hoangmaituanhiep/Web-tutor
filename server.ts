import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
]);

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // 1. Parse uploaded PDF / DOCX / TXT document into structured ExamFlow schema
  app.post('/api/ai/parse-exam', async (req: Request, res: Response) => {
    try {
      const { textContent, pdfBase64, fileName, category } = req.body as {
        textContent?: unknown;
        pdfBase64?: unknown;
        fileName?: unknown;
        category?: unknown;
      };

      const hasText =
        typeof textContent === 'string' && textContent.trim().length > 0;
      const hasPdf =
        typeof pdfBase64 === 'string' && pdfBase64.trim().length > 0;

      if (!hasText && !hasPdf) {
        res.status(400).json({
          error: 'Provide either extracted document text or a PDF payload.',
        });
        return;
      }

      if (hasText && (textContent as string).length > 300_000) {
        res.status(400).json({ error: 'Document text exceeds size limit.' });
        return;
      }

      if (hasPdf && (pdfBase64 as string).length > 30_000_000) {
        res.status(400).json({ error: 'PDF payload exceeds size limit.' });
        return;
      }

      const ai = getAiClient();

      const systemInstruction = `You are an expert English and IELTS exam digitizer for ExamFlow.
Parse the provided exam document (${typeof fileName === 'string' ? fileName : 'document'}, category hint: ${typeof category === 'string' ? category : 'Mixed'}) into clean structured JSON.

Rules:
1. Group questions into logical sections. Choose each section's layoutType carefully:
   - "listening": for listening / audio sections, form/note/table completion, map/diagram labeling, listening MCQs.
   - "reading": for reading passages paired with MCQ, TFNG, YNNG, matching_headings, or gap_fill.
   - "cloze": for cloze passages with numbered inline blanks {{1}}, {{2}}, etc. paired with cloze_mcq questions.
   - "focused": for standalone MCQs or sentence_rewrite exercises without a long passage.
2. Supported question types ONLY:
   - "mcq": standard 4-option multiple choice
   - "cloze_mcq": blank inside a cloze passage (put {{1}}, {{2}} placeholders inside section.passageText)
   - "tfng": TRUE / FALSE / NOT GIVEN (set options to ["TRUE", "FALSE", "NOT GIVEN"])
   - "ynng": YES / NO / NOT GIVEN (set options to ["YES", "NO", "NOT GIVEN"])
   - "matching_headings": matching headings / paragraphs
   - "gap_fill": short answer / sentence completion with optional wordLimit (integer) and wordLimitText (e.g. "NO MORE THAN TWO WORDS AND/OR A NUMBER")
   - "form_table": IELTS Listening Form/Note/Table completion! Put structured rows in tableRows where each row has cells. Any cell containing a blank must set blankId (e.g. "blank_1"), blankNumber, answerKey (if found in key), wordLimit, and put "{{blank_1}}" in cell.text where the inline input belongs.
   - "map_labeling": IELTS Listening Map/Diagram Labeling (include options like ["A", "B", "C", "D"] or room labels)
   - "sentence_rewrite": original sentence in prompt, optional rewriteKeyword and rewriteStarter.
3. Answer Key Extraction:
   - Scan both inline answers and any Answer Key section at the end of the file.
   - If multiple acceptable variants exist (e.g., "15 or fifteen", "colour/color"), format as slash-separated string like "15 / fifteen".
   - Set hasAnswerKey to true if at least one question has an answer key extracted, otherwise false.
4. Preserve full reading passages accurately in section.passageTitle and section.passageText.
5. Assign sequential question numbers starting at 1, and default points to 1 (or 2 for sentence_rewrite if appropriate).`;

      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (hasPdf) {
        parts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: (pdfBase64 as string).trim(),
          },
        });
        parts.push({
          text: 'Extract all sections, passages, instructions, tables, questions, and answer keys from this PDF exam document.',
        });
      } else {
        parts.push({
          text: `Extract all sections, passages, instructions, tables, questions, and answer keys from this exam document:\n\n${textContent as string}`,
        });
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: { type: Type.STRING },
              hasAnswerKey: { type: Type.BOOLEAN },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    instructions: { type: Type.STRING },
                    layoutType: {
                      type: Type.STRING,
                      enum: ['listening', 'reading', 'cloze', 'focused'],
                    },
                    passageTitle: { type: Type.STRING },
                    passageText: { type: Type.STRING },
                    questions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          number: { type: Type.INTEGER },
                          type: {
                            type: Type.STRING,
                            enum: [
                              'mcq',
                              'cloze_mcq',
                              'tfng',
                              'ynng',
                              'matching_headings',
                              'gap_fill',
                              'form_table',
                              'map_labeling',
                              'sentence_rewrite',
                            ],
                          },
                          prompt: { type: Type.STRING },
                          wordLimit: { type: Type.INTEGER },
                          wordLimitText: { type: Type.STRING },
                          options: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                          },
                          tableRows: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                cells: {
                                  type: Type.ARRAY,
                                  items: {
                                    type: Type.OBJECT,
                                    properties: {
                                      text: { type: Type.STRING },
                                      isHeader: { type: Type.BOOLEAN },
                                      blankId: { type: Type.STRING },
                                      blankNumber: { type: Type.INTEGER },
                                      answerKey: { type: Type.STRING },
                                      wordLimit: { type: Type.INTEGER },
                                    },
                                    required: ['text'],
                                  },
                                },
                              },
                              required: ['cells'],
                            },
                          },
                          answerKey: { type: Type.STRING },
                          explanation: { type: Type.STRING },
                          points: { type: Type.NUMBER },
                          rewriteStarter: { type: Type.STRING },
                          rewriteKeyword: { type: Type.STRING },
                        },
                        required: ['id', 'number', 'type', 'prompt', 'points'],
                      },
                    },
                  },
                  required: ['id', 'title', 'instructions', 'layoutType', 'questions'],
                },
              },
            },
            required: ['suggestedTitle', 'hasAnswerKey', 'sections'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (error) {
      console.error('Error in /api/ai/parse-exam:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to parse document with Gemini.',
      });
    }
  });

  // 2. AI Audio Helper: transcribe audio clip or suggest section timestamps
  app.post('/api/ai/audio-helper', async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, mode, sectionTitles } = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
        mode?: unknown;
        sectionTitles?: unknown;
      };

      if (
        typeof audioBase64 !== 'string' ||
        audioBase64.trim().length === 0 ||
        typeof mimeType !== 'string'
      ) {
        res
          .status(400)
          .json({ error: 'audioBase64 and mimeType are required.' });
        return;
      }

      const normalizedMime = mimeType.toLowerCase().split(';')[0].trim();
      if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
        res.status(400).json({ error: `Unsupported audio MIME type: ${normalizedMime}` });
        return;
      }

      if (audioBase64.length > 30_000_000) {
        res.status(400).json({ error: 'Audio clip exceeds 20MB upload limit.' });
        return;
      }

      const ai = getAiClient();

      if (mode === 'timestamps') {
        const titlesList = Array.isArray(sectionTitles)
          ? sectionTitles.filter((t): t is string => typeof t === 'string')
          : [];
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: audioBase64.trim(),
                },
              },
              {
                text: `Analyze this listening exam audio track and suggest exact start timestamps (in seconds) for each listening part/section. Section titles to map if applicable: ${titlesList.join(', ') || 'Part 1, Part 2, Part 3, Part 4'}.`,
              },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                transcriptSummary: { type: Type.STRING },
                timestamps: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      startTimeSeconds: { type: Type.INTEGER },
                      summary: { type: Type.STRING },
                    },
                    required: ['label', 'startTimeSeconds', 'summary'],
                  },
                },
              },
              required: ['transcriptSummary', 'timestamps'],
            },
          },
        });
        const parsed = JSON.parse((response.text ?? '{}').trim());
        res.json(parsed);
        return;
      }

      // Default: transcribe using gemini-3.5-transcribe
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime,
                data: audioBase64.trim(),
              },
            },
            {
              text: 'Transcribe this exam listening audio accurately with speaker labels and [MM:SS] timestamps at major transitions.',
            },
          ],
        },
      });

      res.json({ transcript: (response.text ?? '').trim() });
    } catch (error) {
      console.error('Error in /api/ai/audio-helper:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Audio helper failed.',
      });
    }
  });

  // 3. Semantic check for Sentence Rewriting (triggered on demand by teacher "AI Verify")
  app.post('/api/ai/verify-rewrite', async (req: Request, res: Response) => {
    try {
      const {
        originalPrompt,
        rewriteKeyword,
        rewriteStarter,
        expectedAnswer,
        studentAnswer,
      } = req.body as {
        originalPrompt?: unknown;
        rewriteKeyword?: unknown;
        rewriteStarter?: unknown;
        expectedAnswer?: unknown;
        studentAnswer?: unknown;
      };

      if (
        typeof originalPrompt !== 'string' ||
        typeof studentAnswer !== 'string'
      ) {
        res
          .status(400)
          .json({ error: 'originalPrompt and studentAnswer are required.' });
        return;
      }

      if (!studentAnswer.trim()) {
        res.json({
          isEquivalent: false,
          scoreRatio: 0,
          feedback: 'No answer was submitted by the student.',
        });
        return;
      }

      const ai = getAiClient();

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Evaluate this student's sentence rewriting answer.
Original prompt: ${originalPrompt}
Required keyword (if any): ${typeof rewriteKeyword === 'string' && rewriteKeyword ? rewriteKeyword : 'None'}
Required starter (if any): ${typeof rewriteStarter === 'string' && rewriteStarter ? rewriteStarter : 'None'}
Reference Answer Key: ${typeof expectedAnswer === 'string' ? expectedAnswer : 'Not provided'}
Student Answer: ${studentAnswer}

Determine whether the student's sentence is grammatically valid, respects any required keyword/starter, and preserves the exact meaning of the original sentence. Return scoreRatio as 1 for fully equivalent, 0.5 for minor grammatical/lexical flaw with preserved meaning, or 0 for incorrect.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isEquivalent: { type: Type.BOOLEAN },
              scoreRatio: { type: Type.NUMBER },
              feedback: { type: Type.STRING },
            },
            required: ['isEquivalent', 'scoreRatio', 'feedback'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (error) {
      console.error('Error in /api/ai/verify-rewrite:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Semantic verification failed.',
      });
    }
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ExamFlow server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start ExamFlow server:', err);
  process.exit(1);
});
