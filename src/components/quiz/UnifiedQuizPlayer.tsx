import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Exam } from '../../pages/Pages';
import { RotateCw, Clock, AlertTriangle, CheckCircle2, XCircle, ChevronLeft, ChevronRight, Menu, BookOpen, PenTool, Check } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { clearCache, addExamToOutbox, removeExamFromOutbox, isExamPendingSync } from '../../lib/cache';
import { setExamActive } from '../../lib/autoUpdate';
import { useBackStep } from '../../lib/useBackStep';

// Helper function to format passages and cloze texts coherently
export function formatPassageText(text: string): string[] {
  if (!text) return [];
  // Split by double newlines to detect paragraphs
  const paragraphs = text.split(/\n\s*\n|\r\n\s*\r\n/);
  return paragraphs
    .map(p => {
      // Replace single newlines or carriage returns with spaces to join split lines
      let clean = p.replace(/[\r\n]+/g, ' ');
      // Replace multiple spaces with a single space
      clean = clean.replace(/\s+/g, ' ');
      return clean.trim();
    })
    .filter(Boolean);
}

export function formatMathAndChem(text: string): string {
  if (!text) return '';
  
  // 0. Keep option/question images hosted on our own VPS (R81/R89 picture PYQs) as real <img> tags.
  const keptImgs: string[] = [];
  let formatted = String(text).replace(/<img\s+[^>]*src=["'](https:\/\/187-127-191-163\.sslip\.io\/images\/q\/[A-Za-z0-9_\-\/\.]+)["'][^>]*>/g, (_m, src) => {
    keptImgs.push(src);
    return `@@KEEPIMG${keptImgs.length - 1}@@`;
  });

  // 0b. (R97) Clean imported HTML/LaTeX leftovers so they never show as raw text.
  // (R97) repair LaTeX commands whose backslash was eaten by JSON escapes (\t, \f, \r, \b, \n)
  formatted = formatted
    .replace(/\f(rac)/g, '\\f$1')
    .replace(/\t(imes|heta|an(?![a-zA-Z])|ext\{|riangle|au(?![a-zA-Z]))/g, '\\t$1')
    .replace(/\r(ightarrow|ho(?![a-zA-Z])|ight(?![a-zA-Z]))/g, '\\r$1')
    .replace(/\x08(eta|ar\{|ecause)/g, '\\b$1')
    .replace(/\n(eq(?![a-z])|u(?![a-zA-Z])|abla)/g, '\\n$1');
  // (R97) $...$ math wrappers that hold a simple formula, and stray single $ after a formula
  formatted = formatted
    .replace(/\$([^$\n]{1,80}?)\$/g, (m, x) => (/^\S(.*\S)?$/.test(x) && /[=^_\\+\-*\/<>()]|^[a-zA-Z]$/.test(x)) ? x : m)
    .replace(/([0-9a-zA-Z)])\$(?![\s0-9]|$)/g, '$1').replace(/([0-9a-zA-Z)])\$(?=[\s,.;:)]*(\s|$|[\u0980-\u09ff]))(?![\s]*[0-9])/g, '$1')
    .replace(/(^|[\s(\[:])\$(?=[a-zA-Z(\\][^$\n]{0,60}[=⇒])/g, '$1');
  formatted = formatted
    .replace(/\\?&amp;(?=[a-zA-Z#][a-zA-Z0-9]*;)/g, '&').replace(/\\(&[a-zA-Z]+;)/g, '$1').replace(/&ang;/g, '∠')
    .replace(/&alpha;/g, 'α').replace(/&beta;/g, 'β').replace(/&gamma;/g, 'γ').replace(/&delta;/g, 'δ').replace(/&euro;/g, '€').replace(/&pound;/g, '£').replace(/&rupee;/g, '₹')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d)))
    .replace(/&rsquo;|&lsquo;/g, "'").replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&hellip;/g, '…').replace(/&deg;/g, '°').replace(/&minus;/g, '−').replace(/&rarr;/g, '→')
    .replace(/&frac12;/g, '½').replace(/&frac14;/g, '¼').replace(/&frac34;/g, '¾').replace(/&radic;/g, '√')
    .replace(/&le;/g, '≤').replace(/&ge;/g, '≥').replace(/&ne;/g, '≠').replace(/&theta;/g, 'θ').replace(/&pi;/g, 'π')
    .replace(/\\implies/g, '⇒').replace(/\\iff/g, '⇔').replace(/\\cdots|\\ldots|\\dots/g, '…')
    .replace(/\\ne(?![a-zA-Z])/g, '≠').replace(/\\sim(?![a-zA-Z])/g, '∼').replace(/\\propto/g, '∝')
    .replace(/\\parallel/g, '∥').replace(/\\perp/g, '⊥').replace(/\\cong/g, '≅').replace(/\\equiv/g, '≡')
    .replace(/\\in(?![a-zA-Z])/g, '∈').replace(/\\cup/g, '∪').replace(/\\cap/g, '∩').replace(/\\square/g, '□')
    .replace(/\\(mathbf|mathit|boldsymbol|overline|bar|vec|hat)\{([^{}]*)\}/g, '$2')
    .replace(/\\displaystyle|\\limits/g, '').replace(/\\[dt]frac/g, '\\frac')
    .replace(/\{\\rm\{([^{}]*)\}\}/g, '$1').replace(/\\rm\{([^{}]*)\}/g, '$1').replace(/\\rm(?![a-zA-Z])\s*/g, '')
    .replace(/\\(max|min|gcd|lcm|deg)(?![a-zA-Z])/g, '$1')
    .replace(/\\rho/g, 'ρ').replace(/\\tau/g, 'τ').replace(/\\Omega/g, 'Ω').replace(/\\omega/g, 'ω').replace(/\\Sigma/g, 'Σ').replace(/\\nu(?![a-zA-Z])/g, 'ν').replace(/\\Phi/g, 'Φ').replace(/\\Theta/g, 'Θ')
    .replace(/\\frac\s*(\d)\s*(\d)(?!\d)/g, '\\frac{$1}{$2}')
    .replace(/\\frac\s+\{/g, '\\frac{')
    .replace(/\\frac\{([^{}]+)\}(\d)(?!\d)/g, '\\frac{$1}{$2}')
    .replace(/\\sqrt\[3\]\{([^{}]+)\}/g, '∛($1)').replace(/\\operatorname\{([^{}]*)\}/g, '$1').replace(/\\mathrm\{~?([^{}]*)\}/g, '$1')
    .replace(/\{\{([^{}]*)\}\}/g, '{$1}')
    .replace(/\{([^{}]+)\}\s*\\over\s*\{?([^{}\s]+)\}?/g, '($1)/($2)')
    .replace(/\s*\\over\s*/g, '/')
    .replace(/&#39;|&#039;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&ndash;/g, '-')
    .replace(/&mdash;/g, '—')
    .replace(/&times;/g, '×')
    .replace(/&divide;/g, '÷')
    .replace(/<br\s*\/?>/gi, '@@BR@@')
    .replace(/<\/p>\s*<p[^>]*>/gi, '@@BR@@')
    .replace(/<sup>(.*?)<\/sup>/gi, '^{$1}')
    .replace(/<sub>(.*?)<\/sub>/gi, '_{$1}')
    .replace(/<\/?(p|span|div|b|strong|i|em|u|font)(\s[^>]*)?>/gi, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\^\{\\circ\}|\^\\circ/g, '°')
    .replace(/\\circ/g, '°')
    .replace(/\\left(?![a-zA-Z])|\\right(?![a-zA-Z])/g, '')
    .replace(/\\[,;:!]|\\quad|\\qquad/g, ' ')
    .replace(/\\%/g, '%')
    .replace(/\\\{/g, '{').replace(/\\\}/g, '}')
    .replace(/\\cdot/g, '·')
    .replace(/\\therefore/g, '∴').replace(/\\because/g, '∵')
    .replace(/\\angle/g, '∠').replace(/\\triangle/g, '△')
    .replace(/\\(sin|cos|tan|cot|sec|cosec|csc|log|ln)(?![a-zA-Z])/g, '$1');
  // \sqrt{...} -> √x or √(x+y); \sqrt 3 -> √3
  {
    let prevS;
    do {
      prevS = formatted;
      formatted = formatted.replace(/\\sqrt\{([^{}]+)\}/g, (_m, x) => /^[A-Za-z0-9.]+$/.test(x.trim()) ? `√${x.trim()}` : `√(${x.trim()})`);
    } while (formatted !== prevS);
    formatted = formatted.replace(/\\sqrt\s*/g, '√');
  }

  // 1. Escape HTML entities first to prevent breaking rendering with math inequalities (e.g. < or >)
  formatted = formatted
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  // 2. Remove LaTeX math wrappers like $...$ only if it looks like a formula (contains ^, _, \, {, })
  formatted = formatted.replace(/\$(.*?[\\^_\{\\}].*?)\$/g, '$1');
  
  // 3. Remove standard LaTeX wrappers like \( ... \) or \[ ... \]
  formatted = formatted.replace(/\\\(|\\\)/g, '');
  formatted = formatted.replace(/\\\[|\\\]/g, '');

  // 4. LaTeX bold/italic/text formatting
  formatted = formatted.replace(/\\textbf\{([^\}]+)\}/g, '<strong>$1</strong>');
  formatted = formatted.replace(/\\textit\{([^\}]+)\}/g, '<em>$1</em>');
  formatted = formatted.replace(/\\mathrm\{([^\}]+)\}/g, '<span class="font-sans">$1</span>');
  formatted = formatted.replace(/\\text\{([^\}]+)\}/g, '<span>$1</span>');

  // 4b. (R97) Resolve inner super/subscripts and redundant brace pairs first, so nested \frac{...} can match.
  if (/\\[a-zA-Z]|\^\{|_\{/.test(String(text))) {
    let prevB;
    do {
      prevB = formatted;
      formatted = formatted.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>').replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>');
      formatted = formatted.replace(/\{\{([^{}]*)\}\}/g, '{$1}').replace(/(^|[^a-zA-Z}])\{([^{}]*)\}(?!\{)/g, (m, a, b) => /\\frac$/.test(a) ? m : `${a}${b}`);
    } while (formatted !== prevB);
  }
  // 5. Fractions: \frac{a}{b} -> structured fractions
  let prev;
  do {
    prev = formatted;
    formatted = formatted.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, 
      '<span class="inline-block align-middle text-center mx-1" style="font-size: 0.85em; line-height: 1.1;"><span class="block border-b border-zinc-650 pb-0.5">$1</span><span class="block pt-0.5">$2</span></span>'
    );
  } while (formatted !== prev);

  // 6. Superscripts:
  // Curly braces: x^{2+} -> x<sup>2+</sup>
  formatted = formatted.replace(/\^\{([^\}]+)\}/g, '<sup>$1</sup>');
  // No braces: x^2 or Na^+ or Mg^2+ -> x<sup>2</sup> or Na<sup>+</sup>
  formatted = formatted.replace(/\^([0-9]+[+\-]+|[+\-]+|[0-9]+|[a-zA-Z])/g, '<sup>$1</sup>');

  // 7. Subscripts:
  // Curly braces: H_{2} -> H<sub>2</sub>
  formatted = formatted.replace(/\_\{([^\}]+)\}/g, '<sub>$1</sub>');
  // No braces: H_2 or x_i -> H<sub>2</sub> or x<sub>i</sub>
  formatted = formatted.replace(/\_([0-9]+|[a-zA-Z]|[+\-]+)/g, '<sub>$1</sub>');

  // 8. Math & Chemistry symbols replacement
  const symbolMap: Record<string, string> = {
    '\\\\rightarrow': '→',
    '\\\\to': '→',
    '\\\\leftarrow': '←',
    '\\\\rightleftharpoons': '⇌',
    '\\\\leftrightarrow': '↔',
    '\\\\Rightarrow': '⇒',
    '\\\\Leftarrow': '⇐',
    '\\\\le': '≤',
    '\\\\leq': '≤',
    '\\\\ge': '≥',
    '\\\\geq': '≥',
    '\\\\times': '×',
    '\\\\div': '÷',
    '\\\\pm': '±',
    '\\\\degree': '°',
    '\\\\neq': '≠',
    '\\\\approx': '≈',
    '\\\\infty': '∞',
    '\\\\alpha': 'α',
    '\\\\beta': 'β',
    '\\\\gamma': 'γ',
    '\\\\delta': 'δ',
    '\\\\Delta': 'Δ',
    '\\\\theta': 'θ',
    '\\\\pi': 'π',
    '\\\\lambda': 'λ',
    '\\\\omega': 'ω',
    '\\\\mu': 'μ',
    '\\\\phi': 'φ',
    '\\\\sigma': 'σ',
    '\\\\psi': 'ψ',
    '\\\\eta': 'η',
    '\\\\epsilon': 'ε',
  };

  Object.entries(symbolMap).forEach(([key, val]) => {
    formatted = formatted.replace(new RegExp(key, 'g'), val);
  });

  if (/\\[a-zA-Z]/.test(String(text))) {
    formatted = formatted.replace(/\\ /g, ' ').replace(/[{}]/g, '');
  }
  formatted = formatted.replace(/@@BR@@/g, '<br/>');
  // Restore kept VPS images
  formatted = formatted.replace(/@@KEEPIMG(\d+)@@/g, (_m, n) => `<img src="${keptImgs[Number(n)]}" alt="" class="inline-block max-h-28 max-w-full bg-white rounded p-1 align-middle" />`);
  return formatted;
}

export function UnifiedQuizPlayer({ exam, onBack, isPreview = false }: { exam: Exam, onBack: () => void, isPreview?: boolean }) {
  const { user } = useAuth();

  // While an exam is open, the app never auto-reloads for an update (it waits until the exam closes).
  useEffect(() => {
    setExamActive(true);
    return () => setExamActive(false);
  }, []);
  
  // Custom screen orientation lock / landscape simulation
  const [isForcedLandscape, setIsForcedLandscape] = useState(false);
  
  // Screen and exam state machines
  const [screen, setScreen] = useState<'AGREEMENT' | 'LANDING' | 'QUIZ' | 'RESULT'>('AGREEMENT');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [userAnswers, setUserAnswers] = useState<Record<number, number>>({});
  const [questionStates, setQuestionStates] = useState<string[]>([]);
  const [timeLeft, setTimeLeft] = useState(0);
  const [lang, setLang] = useState('en');
  const [agreed, setAgreed] = useState(false);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [checkingResult, setCheckingResult] = useState(true);
  const [resultSummary, setResultSummary] = useState<{ score: number, total: number, correct: number, wrong: number, skipped: number } | null>(null);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [reviewLang, setReviewLang] = useState('en');
  const [submittingResult, setSubmittingResult] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showTabWarning, setShowTabWarning] = useState(false);

  // Intercept Back button during active exam; show custom confirmation dialog
  useBackStep('quiz_running', screen === 'QUIZ', () => {
    setShowLeaveConfirm(true);
    return false; // Prevents popping out without confirmation
  });

  const [searchParams, setSearchParams] = useSearchParams();

  // Track active attempt in URL search params (?attempt=<id>)
  useEffect(() => {
    if (screen === 'QUIZ') {
      if (searchParams.get('attempt') !== (exam.id || 'running')) {
        setSearchParams(prev => {
          const next = new URLSearchParams(prev);
          next.set('attempt', exam.id || 'running');
          return next;
        }, { replace: false });
      }
    } else {
      if (searchParams.has('attempt')) {
        setSearchParams(prev => {
          const next = new URLSearchParams(prev);
          next.delete('attempt');
          return next;
        }, { replace: true });
      }
    }
  }, [screen, exam.id, searchParams, setSearchParams]);

  useEffect(() => {
    return () => {
      setSearchParams(prev => {
        if (!prev.has('attempt')) return prev;
        const next = new URLSearchParams(prev);
        next.delete('attempt');
        return next;
      }, { replace: true });
    };
  }, [setSearchParams]);

  // During outer screens (Agreement, Landing, Result): Back cleanly exits player
  useBackStep('quiz_outer', screen !== 'QUIZ', () => {
    onBack();
  });

  // Load questions, passages and configs
  const quizData = useMemo(() => {
    try {
       if (typeof exam.quizData === 'string') {
         return JSON.parse(exam.quizData || '[]');
       }
       return exam.quizData || [];
    } catch (e) {
       console.error("[QuizPlayer] JSON parse error in exam.quizData:", e);
       return [];
    }
  }, [exam.quizData]);

  const questionsRaw = (quizData !== null && typeof quizData === 'object' && !Array.isArray(quizData)) ? quizData.questions || [] : quizData;
  
  const normalizeQuestions = (rawQs: any[]) => {
     return rawQs.map((q, idx) => {
         const parseOptions = (opts: any) => {
             if (Array.isArray(opts)) return opts;
             if (opts && typeof opts === 'object') {
                 // keep positions A-D fixed (no filter), otherwise the answer index would shift
                 return ['A', 'B', 'C', 'D'].map(k => (opts[k] === undefined || opts[k] === null) ? '' : opts[k]);
             }
             return [];
         };
         const getCorrectIndex = (ans: any, opts: any[]) => {
             if (typeof ans === 'number' && Number.isFinite(ans)) return ans;
             if (typeof ans === 'string') {
                 const u = ans.trim().toUpperCase();
                 if (u === 'A') return 0;
                 if (u === 'B') return 1;
                 if (u === 'C') return 2;
                 if (u === 'D') return 3;
                 if (/^\d+$/.test(u)) return parseInt(u, 10);
                 // answer given as the option text
                 const i = (opts || []).findIndex((o: any) => String(o).trim().toLowerCase() === ans.trim().toLowerCase());
                 if (i >= 0) return i;
             }
             // unknown key: never silently treat "A" as correct
             console.warn('[QuizPlayer] unknown answer key for question', q?.id ?? idx, ans);
             return -1;
         };
         
         const qBn = q.question_bn || q?.bengali?.question || q.question || '';
         const qEn = q.question_en || q?.english?.question || q.question || '';
         
         const optBn = q.options_bn || q?.bengali?.options || q.options || [];
         const optEn = q.options_en || q?.english?.options || q.options || [];
         
         const expBn = q.explanation_bn || q?.bengali?.explanation || q.explanation || '';
         const expEn = q.explanation_en || q?.english?.explanation || q.explanation || '';
         
         const answer = q.correctIndex !== undefined ? q.correctIndex : (q.correct_answer || q.answer || q?.bengali?.answer || q?.english?.answer);

         return {
             ...q,
             id: q.id || q.serial_number || String(idx + 1),
             question_bn: qBn,
             // Bengali options that are all blank fall back to English (otherwise students see empty options)
             options_bn: (() => { const o = parseOptions(optBn); return o.some((x: any) => String(x ?? '').trim()) ? o : []; })(),
             explanation_bn: expBn,
             question_en: qEn,
             options_en: parseOptions(optEn),
             explanation_en: expEn,
             correctIndex: getCorrectIndex(answer, parseOptions(optEn).length ? parseOptions(optEn) : parseOptions(optBn)),
             image: q.image || q.imageUrl || q.img || ''
         };
     });
  };

  const questions = Array.isArray(questionsRaw) ? normalizeQuestions(questionsRaw) : [];
  const passageRaw = (!Array.isArray(quizData) && quizData !== null) ? quizData.passage : '';
  const passage = typeof passageRaw === 'string' ? passageRaw : '';

  const rootConfig = {
     totalTime: (exam as any).timeLimit ? (exam as any).timeLimit * 60 : undefined,
     marksCorrect: (exam as any).marksCorrect,
     marksWrong: (exam as any).marksWrong > 0 ? -(exam as any).marksWrong : (exam as any).marksWrong
  };

  const parsedConfig = (quizData !== null && typeof quizData === 'object' && !Array.isArray(quizData) && quizData.config) ? quizData.config : {};
  const config = { 
    totalTime: rootConfig.totalTime ?? 1800, 
    marksCorrect: rootConfig.marksCorrect ?? 2, 
    ...parsedConfig,
    marksWrong: parsedConfig.marksWrong !== undefined ? -Math.abs(parsedConfig.marksWrong) : (rootConfig.marksWrong !== undefined ? -Math.abs(rootConfig.marksWrong) : -0.5)
  };

  function getLocalSubmittedExams(userId: string): Set<string> {
    try {
      const raw = localStorage.getItem(`mc_submitted_exams_${userId}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr);
      }
    } catch (e) {}
    return new Set();
  }

  function addLocalSubmittedExam(userId: string, examId: string): void {
    try {
      const set = getLocalSubmittedExams(userId);
      set.add(examId);
      localStorage.setItem(`mc_submitted_exams_${userId}`, JSON.stringify(Array.from(set)));
    } catch (e) {}
  }

  // Initialize and check attempts
  useEffect(() => {
    if (!user || isPreview) {
       setCheckingResult(false);
       return;
    }
    const checkPrevious = async () => {
       if ((exam as any).allowMultipleAttempts) {
          setCheckingResult(false);
          return;
       }

       // 1. Check localStorage submitted list first (no GAS call if found)
       const localSubmitted = getLocalSubmittedExams(user.uid);
       if (localSubmitted.has(exam.id) || isExamPendingSync(user.uid, exam.id)) {
          setAlreadySubmitted(true);
          setCheckingResult(false);
          return;
       }

       // 2. Not in local list -> call lightweight api.hasSubmitted
       try {
          const submitted = await api.hasSubmitted(exam.id, user.uid);
          if (submitted) {
             addLocalSubmittedExam(user.uid, exam.id);
             setAlreadySubmitted(true);
          }
       } catch (err) {
          console.warn('Could not check previous result:', err);
       } finally {
          setCheckingResult(false);
       }
    };
    checkPrevious();
  }, [user?.uid, exam.id, isPreview]);

  // Restore states from local storage for auto-resume
  useEffect(() => {
     if (questions.length === 0 || checkingResult) return;
     
     const initialStates = Array(questions.length).fill('unvisited');
     
     if (isPreview) {
        setQuestionStates(initialStates);
        return;
     }

     const endTime = localStorage.getItem(`quiz_endtime_${user?.uid || 'guest'}_${exam.id}`);
     if (endTime) {
        const remaining = Math.max(0, Math.floor((parseInt(endTime) - Date.now()) / 1000));
        if (remaining > 0) {
           setAgreed(true);
           setScreen('QUIZ');
           
           // Restore answers
           const savedAnswers = localStorage.getItem(`quiz_answers_${user?.uid || 'guest'}_${exam.id}`);
           if (savedAnswers) {
             try { setUserAnswers(JSON.parse(savedAnswers)); } catch (e) {}
           }
           
           // Restore states
           const savedStates = localStorage.getItem(`quiz_states_${user?.uid || 'guest'}_${exam.id}`);
           if (savedStates) {
             try { setQuestionStates(JSON.parse(savedStates)); } catch (e) { setQuestionStates(initialStates); }
           } else {
             setQuestionStates(initialStates);
           }

           // Restore active question index
           const savedIdx = localStorage.getItem(`quiz_currentidx_${user?.uid || 'guest'}_${exam.id}`);
           if (savedIdx) {
             try { setCurrentIdx(parseInt(savedIdx)); } catch (e) {}
           }
        } else {
           // Auto-submit the saved answers!
           if (!alreadySubmitted) {
              const savedAnswers = localStorage.getItem(`quiz_answers_${user?.uid || 'guest'}_${exam.id}`);
              let parsedAnswers = {};
              if (savedAnswers) {
                try { parsedAnswers = JSON.parse(savedAnswers); } catch (e) {}
              }
              handleComplete(parsedAnswers);
           } else {
              clearQuizStorage();
              setQuestionStates(initialStates);
           }
        }
     } else {
        setQuestionStates(initialStates);
     }
  }, [exam.id, isPreview, questions.length, checkingResult, alreadySubmitted]);

  const clearQuizStorage = () => {
    localStorage.removeItem(`quiz_endtime_${user?.uid || 'guest'}_${exam.id}`);
    localStorage.removeItem(`quiz_answers_${user?.uid || 'guest'}_${exam.id}`);
    localStorage.removeItem(`quiz_states_${user?.uid || 'guest'}_${exam.id}`);
    localStorage.removeItem(`quiz_currentidx_${user?.uid || 'guest'}_${exam.id}`);
  };

  const userAnswersRef = useRef(userAnswers);
  const hasSubmittedRef = useRef(false);
  useEffect(() => {
    userAnswersRef.current = userAnswers;
  }, [userAnswers]);

  // Anti-cheat listeners
  useEffect(() => {
    if (screen !== 'QUIZ') return;

    const handleCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      alert("Copying is disabled during an active exam.");
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      alert("Right-click is disabled during an active exam.");
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
         setShowTabWarning(true);
      }
    };

    document.addEventListener('copy', handleCopy);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [screen]);

  // Countdown timer effect
  useEffect(() => {
    if (screen === 'QUIZ') {
      const endTimeStr = localStorage.getItem(`quiz_endtime_${user?.uid || 'guest'}_${exam.id}`);
      if (!endTimeStr) return;
      
      const updateTimer = () => {
         const remaining = Math.max(0, Math.floor((parseInt(endTimeStr) - Date.now()) / 1000));
         setTimeLeft(remaining);
         if (remaining <= 0) {
            handleComplete(userAnswersRef.current);
         }
      };
      
      updateTimer();
      const timer = setInterval(updateTimer, 1000);
      return () => clearInterval(timer);
    }
  }, [screen, exam.id]);

  // State synchronization helper
  const saveStateToLocalStorage = (answers: Record<number, number>, states: string[], idx: number) => {
    if (isPreview) return;
    localStorage.setItem(`quiz_answers_${user?.uid || 'guest'}_${exam.id}`, JSON.stringify(answers));
    localStorage.setItem(`quiz_states_${user?.uid || 'guest'}_${exam.id}`, JSON.stringify(states));
    localStorage.setItem(`quiz_currentidx_${user?.uid || 'guest'}_${exam.id}`, idx.toString());
  };

  const startQuiz = () => {
    setScreen('QUIZ');
    
    let endTime = localStorage.getItem(`quiz_endtime_${user?.uid || 'guest'}_${exam.id}`);
    if (!endTime) {
       endTime = (Date.now() + config.totalTime * 1000).toString();
       localStorage.setItem(`quiz_endtime_${user?.uid || 'guest'}_${exam.id}`, endTime);
    }
    
    const initialStates = Array(questions.length).fill('unvisited');
    
    setUserAnswers({});
    setQuestionStates(initialStates);
    setCurrentIdx(0);
    saveStateToLocalStorage({}, initialStates, 0);
  };

  const transitionState = (fromIdx: number, action: 'saveAndNext' | 'nextAndReview' | 'navigate') => {
    const chosen = userAnswers[fromIdx];
    let updatedStates = [...questionStates];

    if (action === 'saveAndNext') {
      if (chosen !== undefined) {
        updatedStates[fromIdx] = 'saved';
      } else {
        updatedStates[fromIdx] = 'skipped';
      }
    } else if (action === 'nextAndReview') {
      if (chosen !== undefined) {
        updatedStates[fromIdx] = 'review_answered';
      } else {
        updatedStates[fromIdx] = 'review_unanswered';
      }
    } else if (action === 'navigate') {
      const currentState = updatedStates[fromIdx] || 'unvisited';
      if (currentState !== 'review_answered' && currentState !== 'review_unanswered') {
        if (chosen !== undefined) {
          updatedStates[fromIdx] = 'saved';
        } else {
          updatedStates[fromIdx] = 'skipped';
        }
      }
    }

    setQuestionStates(updatedStates);
    saveStateToLocalStorage(userAnswers, updatedStates, currentIdx);
    return updatedStates;
  };

  const jumpToQuestion = (newIdx: number) => {
    if (newIdx < 0 || newIdx >= questions.length) return;
    
    // 1. Transition state for the old question index
    const updatedStates = transitionState(currentIdx, 'navigate');
    
    setQuestionStates(updatedStates);
    setCurrentIdx(newIdx);
    saveStateToLocalStorage(userAnswers, updatedStates, newIdx);
  };

  const saveAndNext = () => {
    const updatedStates = transitionState(currentIdx, 'saveAndNext');
    if (currentIdx < questions.length - 1) {
      const nextIdx = currentIdx + 1;
      setQuestionStates(updatedStates);
      setCurrentIdx(nextIdx);
      saveStateToLocalStorage(userAnswers, updatedStates, nextIdx);
    } else {
      setShowSubmitConfirm(true);
    }
  };

  const nextAndReview = () => {
    const updatedStates = transitionState(currentIdx, 'nextAndReview');
    if (currentIdx < questions.length - 1) {
      const nextIdx = currentIdx + 1;
      setQuestionStates(updatedStates);
      setCurrentIdx(nextIdx);
      saveStateToLocalStorage(userAnswers, updatedStates, nextIdx);
    } else {
      setShowSubmitConfirm(true);
    }
  };

  const prevQuestion = () => {
    if (currentIdx > 0) {
      jumpToQuestion(currentIdx - 1);
    }
  };

  const clearResponse = () => {
    const nextAnswers = { ...userAnswers };
    delete nextAnswers[currentIdx];
    
    let nextStates = [...questionStates];
    const currentState = nextStates[currentIdx] || 'unvisited';
    if (currentState === 'review_answered') {
      nextStates[currentIdx] = 'review_unanswered';
    } else if (currentState === 'saved') {
      nextStates[currentIdx] = 'skipped';
    }
    
    setUserAnswers(nextAnswers);
    setQuestionStates(nextStates);
    saveStateToLocalStorage(nextAnswers, nextStates, currentIdx);
  };

  // Click once to select, click second time to deselect
  const selectOption = (optIdx: number) => {
    const nextAnswers = { ...userAnswers };
    let nextStates = [...questionStates];
    
    if (nextAnswers[currentIdx] === optIdx) {
      delete nextAnswers[currentIdx];
      const currentState = nextStates[currentIdx] || 'unvisited';
      if (currentState === 'review_answered') {
        nextStates[currentIdx] = 'review_unanswered';
      } else if (currentState === 'saved') {
        nextStates[currentIdx] = 'skipped';
      }
    } else {
      nextAnswers[currentIdx] = optIdx;
      const currentState = nextStates[currentIdx] || 'unvisited';
      if (currentState === 'review_unanswered') {
        nextStates[currentIdx] = 'review_answered';
      } else if (currentState !== 'review_answered') {
        nextStates[currentIdx] = 'saved';
      }
    }
    setUserAnswers(nextAnswers);
    setQuestionStates(nextStates);
    saveStateToLocalStorage(nextAnswers, nextStates, currentIdx);
  };

  const handleComplete = async (answers: Record<number, number>) => {
    if (hasSubmittedRef.current) return;
    hasSubmittedRef.current = true; // Lock immediately to prevent double submissions!

    setSubmittingResult(true);
    setSubmissionError(null);
    setMobileDrawerOpen(false);
    
    let score = 0;
    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    
    questions.forEach((q: any, i: number) => {
       if (answers[i] !== undefined) {
         if (answers[i] === q.correctIndex) {
            score += config.marksCorrect;
            correct++;
         } else {
            score += config.marksWrong;
            wrong++;
         }
       } else {
         skipped++;
       }
    });

    const summary = {
       score,
       total: questions.length * config.marksCorrect,
       correct,
       wrong,
       skipped
    };

    if (user && !isPreview) {
      const studentName = (user as any).fullName || user.displayName || user.email || 'Unknown Student';
      const studentPhone = user.phone || '0000000000';
      const resultId = (typeof crypto !== 'undefined' && crypto.randomUUID) 
        ? crypto.randomUUID() 
        : `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

      const submissionPayload = {
         id: resultId,
         examId: exam.id,
         studentId: user.uid,
         studentName,
         studentPhone,
         studentBatchId: (user as any).batchId || '',
         score,
         totalQuestions: questions.length,
         correctAnswers: correct,
         wrongAnswers: wrong,
         skippedAnswers: skipped,
         answersMap: JSON.stringify(answers),
         answersJSON: JSON.stringify(answers),
         submittedAt: new Date().toISOString()
      };

      // 1. Immediately store in local outbox & local submission tracking
      addExamToOutbox(user.uid, submissionPayload);
      clearCache(`result_check_${user.uid}_${exam.id}`);
      addLocalSubmittedExam(user.uid, exam.id);

      // 2. Immediately transition to RESULT screen for zero-latency user experience
      setResultSummary(summary);
      clearQuizStorage();
      setScreen('RESULT');
      setSubmittingResult(false);

      // 3. Dispatch to GAS in background (idempotent; on success removes from outbox)
      api.submitExamResult(submissionPayload as any)
        .then(() => {
          removeExamFromOutbox(user.uid, resultId);
        })
        .catch((saveErr: any) => {
          console.warn('[QuizPlayer] Offline/delayed submission queued in outbox for background retry:', saveErr);
        });
    } else {
      setResultSummary(summary);
      clearQuizStorage();
      setScreen('RESULT');
      setSubmittingResult(false);
    }
  };

  const isBilingual = exam.examType?.includes('Bilingual') || exam.examType?.includes('Reasoning') || exam.examType?.includes('Math') || exam.examType?.includes('GK');

  // Swipe and Drag gesture handling
  let touchStartX = 0;
  let touchStartY = 0;
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const diffX = touchEndX - touchStartX;
    const diffY = touchEndY - touchStartY;

    if (Math.abs(diffX) > 75 && Math.abs(diffY) < 45) {
      if (diffX < 0) {
        // swipe left -> Next
        if (currentIdx < questions.length - 1) {
          jumpToQuestion(currentIdx + 1);
        }
      } else {
        // swipe right -> Previous
        if (currentIdx > 0) {
          jumpToQuestion(currentIdx - 1);
        }
      }
    } else if (touchStartX > window.innerWidth - 60 && diffX < -60 && Math.abs(diffY) < 55) {
      setMobileDrawerOpen(true);
    }
  };

  const activeQuestion = questions[currentIdx];
  const qText = String((lang === 'bn' && activeQuestion?.question_bn) ? activeQuestion.question_bn : (activeQuestion?.question_en || activeQuestion?.question || 'Question ?'));
  const optsRaw = (lang === 'bn' && activeQuestion?.options_bn && activeQuestion.options_bn.length) ? activeQuestion.options_bn : (activeQuestion?.options_en || activeQuestion?.options || []);
  const opts = Array.isArray(optsRaw) ? optsRaw : [];

  // Submit Stats Calculators
  const submitStats = useMemo(() => {
    let answered = 0;
    let review = 0;
    let unvisited = 0;
    
    questions.forEach((_, idx) => {
      const state = questionStates[idx] || 'unvisited';
      if (state === 'saved') {
        answered++;
      } else if (state === 'review_answered') {
        answered++;
        review++;
      } else if (state === 'review_unanswered') {
        review++;
      } else if (state === 'unvisited') {
        unvisited++;
      }
    });
    
    return { answered, review, unvisited };
  }, [questionStates, questions]);

  // Loading Screen
  if (checkingResult) {
     return (
        <div className="p-12 text-center flex flex-col items-center justify-center min-h-[50vh] gap-4 bg-[#121214] text-zinc-100">
          <div className="w-12 h-12 border-4 border-zinc-750 border-t-yellow-500 rounded-full animate-spin"></div>
          <p className="font-bold text-zinc-400">
            Checking your credentials... / যাচাই করা হচ্ছে
          </p>
        </div>
     );
  }

  // Already Submitted Screen
  if (alreadySubmitted) {
     return (
       <div className="flex items-center justify-center p-6 min-h-[80vh] bg-[#121214] text-zinc-100">
         <div className="max-w-md w-full bg-[#1c1c1f] border-4 border-zinc-900 dark:border-zinc-100 p-8 rounded-2xl text-center space-y-6 shadow-[8px_8px_0px_0px_rgba(234,179,8,0.2)]">
           <div className="mx-auto w-14 h-14 bg-red-500/10 border border-red-500/20 text-red-500 rounded-full flex items-center justify-center text-2xl font-bold">⚠️</div>
           <h2 className="serif text-2xl font-black uppercase text-red-500">Exam Already Submitted</h2>
           <p className="font-bold text-zinc-400 text-sm leading-relaxed">
             আপনি ইতিমধ্যে এই পরীক্ষাটি সম্পন্ন করেছেন। আপনার প্রাপ্ত ফলাফল শিক্ষক প্যানেলে সেভ করা রয়েছে।
           </p>
           <div className="flex flex-col gap-3">
             <button 
               onClick={() => setScreen('RESULT')} 
               className="w-full py-3.5 bg-yellow-500 hover:bg-yellow-400 text-zinc-950 text-xs uppercase tracking-widest font-black rounded-xl transition-all border-none cursor-pointer shadow-md"
             >
               📖 প্রশ্ন ও সমাধান পর্যালোচনা করুন (Review Solutions)
             </button>
             <button 
               onClick={onBack} 
               className="w-full py-3.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs uppercase tracking-widest font-bold rounded-xl transition-all border-none cursor-pointer"
             >
               ফোল্ডারে ফিরে যান (Return to Library)
             </button>
           </div>
         </div>
       </div>
     );
  }

  // Empty Quiz Guard
  if (questions.length === 0) {
    console.error("[QuizPlayer] Exam has 0 questions:", exam.id, exam.title);
    return (
      <div className="flex items-center justify-center p-6 min-h-[80vh] bg-[#121214] text-zinc-100">
        <div className="max-w-md w-full bg-[#1c1c1f] border-4 border-red-500 p-8 rounded-2xl text-center space-y-6 shadow-[8px_8px_0px_0px_rgba(239,68,68,0.3)]">
          <div className="mx-auto w-14 h-14 bg-red-500/10 border border-red-500/20 text-red-500 rounded-full flex items-center justify-center text-2xl font-bold">⚠️</div>
          <h2 className="serif text-xl font-black uppercase text-red-400">পরীক্ষার প্রশ্ন পাওয়া যায়নি (Error)</h2>
          <p className="font-bold text-zinc-300 text-sm leading-relaxed">
            এই পরীক্ষার প্রশ্ন লোড করা যায়নি বা এতে কোনো বৈধ প্রশ্ন নেই। দয়া করে ইন্টারনেট সংযোগ পরীক্ষা করে পুনরায় চেষ্টা করুন অথবা শিক্ষকের সাথে যোগাযোগ করুন।
          </p>
          <button onClick={onBack} className="w-full py-3.5 bg-red-600 hover:bg-red-700 text-white text-xs uppercase tracking-widest font-bold rounded-xl transition-all border-none cursor-pointer">
            ফিরে যান (Return to Library)
          </button>
        </div>
      </div>
    );
  }

  // SCREEN 1: Guidelines and Anti-Cheat Agreement (Neobrutalist styling)
  if (screen === 'AGREEMENT') {
     return (
        <div className="flex items-center justify-center p-6 min-h-screen bg-[#121214] text-zinc-100">
           <div className="max-w-xl w-full bg-[#1c1c1f] border-4 border-zinc-900 dark:border-zinc-100 p-8 rounded-2xl shadow-[8px_8px_0px_0px_rgba(234,179,8,0.2)] space-y-6">
              <div className="space-y-2 border-b border-zinc-800 pb-4">
                 <span className="text-[10px] uppercase font-bold tracking-[0.25em] text-red-500">Security Gate</span>
                 <h2 className="serif text-2xl font-black uppercase text-red-500 flex items-center gap-2">
                   ⚠️ Guidelines & Anti-Cheat Agreement
                 </h2>
              </div>
              
              <ul className="list-disc pl-5 space-y-3 font-medium text-xs text-zinc-400 leading-relaxed">
                 <li>Do not switch tabs, minimize the browser, or exit full screen. Doing so will flag your attempt and report it immediately.</li>
                 <li>Text copying, selecting, and right-click context menus are completely disabled.</li>
                 <li>A secure, real-time metadata watermark will display your credentials on screen throughout the session.</li>
                 <li>Make sure your internet connection is stable. The page will auto-save your responses.</li>
              </ul>
              
              <label className="flex items-start gap-3 bg-red-955/10 p-4 border border-red-900/50 rounded-xl cursor-pointer select-none">
                 <input 
                   type="checkbox" 
                   checked={agreed} 
                   onChange={e => setAgreed(e.target.checked)} 
                   className="w-5 h-5 rounded border-zinc-850 bg-zinc-900 accent-red-600 text-red-600 mt-0.5 shrink-0" 
                 />
                 <span className="text-xs font-bold text-red-400 leading-normal">
                   আমি নিয়মাবলী এবং নিরাপত্তা নীতিগুলো পড়েছি এবং কোনো প্রকার অসাধু উপায় অবলম্বন করলে তার ফলাфলের দায়ভার গ্রহণ করলাম।
                 </span>
              </label>
              
              <div className="flex gap-4 pt-2">
                 <button 
                   disabled={!agreed} 
                   onClick={() => setScreen('LANDING')} 
                   className="flex-1 py-3.5 bg-red-650 hover:bg-red-700 text-white text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed shadow-md"
                 >
                    Acknowledge & Next
                 </button>
                 <button 
                   onClick={onBack} 
                   className="px-6 py-3.5 bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-300 text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all cursor-pointer"
                 >
                    Cancel
                 </button>
              </div>
           </div>
        </div>
     );
  }

  // SCREEN 2: Landing Page (Neobrutalist styling)
  if (screen === 'LANDING') {
     return (
       <div className="flex items-center justify-center p-6 min-h-screen bg-[#121214] text-zinc-100">
         <div className="max-w-md w-full bg-[#1c1c1f] border-4 border-zinc-900 dark:border-zinc-100 p-8 rounded-2xl shadow-[8px_8px_0px_0px_rgba(234,179,8,0.2)] space-y-6 text-center">
           <div className="space-y-2">
             <span className="text-[10px] uppercase font-bold tracking-[0.25em] text-[#eab308]">Assessment Entry</span>
             <h1 className="serif text-3xl font-medium tracking-tight text-white">{exam.title}</h1>
             <p className="text-xs text-zinc-400 leading-relaxed">{exam.examType || 'Regular Evaluation'}</p>
           </div>

           <div className="border-t border-b border-zinc-800/80 py-4 text-left grid grid-cols-2 gap-y-3 gap-x-4 text-xs text-zinc-400">
             <div>⏳ Time limit: <span className="font-bold text-zinc-200">{Math.floor(config.totalTime / 60)}m {config.totalTime % 60}s</span></div>
             <div>📝 Total Qs: <span className="font-bold text-zinc-200">{questions.length}</span></div>
             <div>✅ Right answer: <span className="font-bold text-emerald-400">+{config.marksCorrect} marks</span></div>
             <div>❌ Penalty: <span className="font-bold text-red-400">{config.marksWrong} marks</span></div>
           </div>

           <div className="text-left bg-zinc-900/60 p-4 border border-zinc-800 rounded-xl space-y-1">
             <span className="block text-[9px] uppercase tracking-widest text-[#eab308] font-bold">Student Log</span>
             <span className="block text-sm font-semibold text-white">{(user as any)?.fullName || user?.displayName || user?.email || 'Student Student'}</span>
             <span className="block text-[10px] text-zinc-400">Phone: {user?.phone || 'N/A'}</span>
           </div>

           <div className="flex gap-4">
             <button 
               onClick={startQuiz} 
               className="flex-1 py-3.5 bg-yellow-500 hover:bg-yellow-650 text-neutral-950 text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all shadow-md border-none cursor-pointer"
             >
               Begin Assessment
             </button>
             <button 
               onClick={onBack} 
               className="px-6 py-3.5 bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-300 text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all cursor-pointer"
             >
               Back
             </button>
           </div>
         </div>
       </div>
     );
  }

  // SCREEN 4: Results & Explanations review Dashboard (Placed ABOVE the Active Quiz return to fix score display)
  if (screen === 'RESULT') {
     return (
        <div className="min-h-screen bg-[#121214] text-zinc-100 flex flex-col items-center justify-start p-6 max-w-3xl mx-auto w-full py-12">
           <style dangerouslySetInnerHTML={{__html: `
              .serif { font-family: 'Georgia', serif; }
           `}} />

           <div className="w-full bg-[#1c1c1f] border-4 border-zinc-900 dark:border-zinc-100 p-8 rounded-2xl text-center space-y-6 shadow-[8px_8px_0px_0px_rgba(234,179,8,0.2)] mb-8 relative overflow-hidden">
              <div className="space-y-1.5 relative z-10">
                 <span className="text-[10px] uppercase font-bold tracking-[0.25em] text-[#eab308]">Performance Summary</span>
                 <h1 className="serif text-3xl font-black tracking-tight text-white uppercase">Assessment Completed</h1>
                 <p className="text-xs text-zinc-400 font-semibold">
                    Record generated for {(user as any)?.fullName || user?.displayName || 'Student'} on {new Date().toLocaleDateString('en-IN')}
                 </p>
                 {user && isExamPendingSync(user.uid, exam.id) ? (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                       <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
                       <span>⏳ ফলাফল নিরাপদে সংরক্ষিত, ব্যাকগ্রাউন্ডে শিটে সিঙ্ক হচ্ছে...</span>
                    </div>
                 ) : (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                       <span>✓ সফলভাবে জমা হয়েছে</span>
                    </div>
                 )}
              </div>

              {/* Performative metrics grid */}
              {resultSummary && (
                 <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-2xl bg-zinc-900 border border-zinc-800 relative z-10">
                    <div className="text-center p-2">
                       <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Final Score</span>
                       <span className="serif text-2xl font-black block mt-1 text-white">
                          {resultSummary.score.toFixed(1)} <span className="text-sm font-bold text-zinc-500">/ {resultSummary.total.toFixed(1)}</span>
                       </span>
                    </div>
                    <div className="text-center p-2 border-l border-zinc-800">
                       <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Accuracy</span>
                       <span className="serif text-2xl font-black text-emerald-400 block mt-1">
                          {questions.length > 0 ? Math.round((resultSummary.correct / questions.length) * 100) : 0}%
                       </span>
                    </div>
                    <div className="text-center p-2 border-l border-zinc-800">
                       <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Right/Wrong/Skip</span>
                       <span className="font-mono text-xs block mt-2 text-zinc-350">
                          {resultSummary.correct} C / {resultSummary.wrong} W / {resultSummary.skipped} S
                       </span>
                    </div>
                    <div className="text-center p-2 border-l border-zinc-800">
                       <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Time Spent</span>
                       <span className="serif text-2xl font-black text-yellow-500 block mt-1">
                          {Math.floor((config.totalTime - timeLeft) / 60)}m {(config.totalTime - timeLeft) % 60}s
                       </span>
                    </div>
                 </div>
              )}

              <div className="flex flex-col sm:flex-row justify-center items-center gap-3">
                 {isPreview && (
                    <button 
                      onClick={() => {
                         setScreen('QUIZ');
                      }} 
                      className="relative z-10 px-6 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[10px] uppercase tracking-widest font-black rounded-xl transition-all cursor-pointer border border-zinc-750 shadow-md"
                    >
                       Back to Questions / প্রশ্নসমূহে ফিরে যান
                    </button>
                 )}
                 <button 
                   onClick={onBack} 
                   className="relative z-10 px-6 py-2.5 bg-yellow-500 hover:bg-yellow-600 text-neutral-950 text-[10px] uppercase tracking-widest font-black rounded-xl transition-all cursor-pointer border-none shadow-md"
                 >
                    {isPreview ? 'Close Preview & Return to Folder / প্রিভিউ বন্ধ করুন এবং ফোল্ডারে ফিরে যান' : 'Return to Dashboard'}
                 </button>
              </div>
           </div>

           {/* Review of detailed question by question solutions */}
           <div className="w-full space-y-4 text-left">
              <h3 className="serif text-xl italic text-white border-b border-zinc-800 pb-2 flex items-center justify-between">
                 <span>Detailed Explanations & Review</span>
                 <span className="text-[10px] uppercase font-sans tracking-widest font-bold text-zinc-500">Annotated Analysis</span>
              </h3>

              {/* Review Language Toggler */}
              {isBilingual && (
                 <div className="flex justify-end gap-2 items-center my-3 select-none bg-zinc-900/30 p-2 rounded-xl border border-zinc-800/40">
                    <span className="text-xs text-zinc-400 font-medium font-sans">Review Language:</span>
                    <button 
                      onClick={() => setReviewLang('en')} 
                      className={`px-3 py-1 text-[10px] font-bold uppercase rounded cursor-pointer border-none transition-all ${
                         reviewLang === 'en' ? 'bg-zinc-900 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      English
                    </button>
                    <button 
                      onClick={() => setReviewLang('bn')} 
                      className={`px-3 py-1 text-[10px] font-bold uppercase rounded cursor-pointer border-none transition-all ${
                         reviewLang === 'bn' ? 'bg-zinc-900 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      বাংলা
                    </button>
                 </div>
              )}

              <div className="space-y-6 w-full relative z-10">
                 {questions.map((q: any, idx: number) => {
                    const chosenIdx = userAnswers[idx];
                    const correctIdx = q.correctIndex;
                    const isCorrect = chosenIdx === correctIdx;
                    const isSkipped = chosenIdx === undefined;

                    let statusBadge = "";
                    if (isCorrect) {
                      statusBadge = "✅ Correct";
                    } else if (isSkipped) {
                      statusBadge = "◽ Skipped";
                    } else {
                      statusBadge = "❌ Incorrect";
                    }

                    const reviewQText = String((reviewLang === 'bn' && q?.question_bn) ? q.question_bn : (q?.question_en || q?.question || 'Question ?'));
                    const reviewOptsRaw = (reviewLang === 'bn' && q?.options_bn && q.options_bn.length) ? q.options_bn : (q?.options_en || q?.options || []);
                    const reviewOpts = Array.isArray(reviewOptsRaw) ? reviewOptsRaw : [];
                    const reviewExpl = String((reviewLang === 'bn' && q?.explanation_bn) ? q.explanation_bn : (q?.explanation_en || q?.explanation || ''));

                    const reviewPassage = q?.passage || q?.passage_en || q?.passage_bn || passage || '';

                    const correctOptionText = reviewOpts[correctIdx] || '';

                    return (
                       <div key={`review-${idx}`} className="bg-[#1c1c1f] border border-zinc-800 rounded-2xl p-6 shadow-md space-y-4 text-left" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 200px' }}>
                          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
                             <span className="text-[10px] uppercase font-bold tracking-wider text-zinc-500">
                                Question {idx + 1}
                             </span>
                             <span className={`text-[9px] uppercase font-bold px-2.5 py-0.5 rounded-full border ${
                                isCorrect 
                                  ? 'bg-emerald-500 text-white border-emerald-600' 
                                  : isSkipped 
                                    ? 'bg-zinc-800 text-zinc-400 border-zinc-700/30' 
                                    : 'bg-red-500 text-white border-red-600'
                             }`}>
                                {statusBadge}
                             </span>
                          </div>

                          {/* Render passage if applicable for comprehension, cloze tests, or passage-based items */}
                          {reviewPassage && reviewPassage.trim() && (
                             <div className="bg-[#121214] border border-zinc-850 p-4 rounded-xl space-y-2 mb-3 max-h-60 overflow-y-auto">
                                <span className="text-[9px] uppercase font-bold text-yellow-500 tracking-widest block mb-1">Passage / অনুচ্ছেদ</span>
                                 <div className="space-y-3">
                                    {formatPassageText(reviewPassage).map((para, pIdx) => (
                                       <p key={pIdx} className="serif text-xs text-zinc-300 leading-relaxed text-justify indent-6">
                                          {para}
                                       </p>
                                    ))}
                                 </div>
                             </div>
                          )}

                          <p 
                            className="text-sm text-zinc-200 font-semibold leading-relaxed whitespace-pre-wrap"
                            dangerouslySetInnerHTML={{ __html: formatMathAndChem(reviewQText) }}
                          />

                          {/* Review Question Diagram / Image */}
                          {(q?.image || q?.imageUrl) && (
                             <div className="my-3 flex justify-center items-center bg-white p-2 rounded-xl border border-zinc-700 shadow-md max-w-sm mx-auto">
                               <img 
                                 src={q.image || q.imageUrl} 
                                 alt="Question Diagram" 
                                 className="max-h-52 max-w-full object-contain rounded"
                               />
                             </div>
                          )}

                          {/* Jumbled sentences list for Sentence Rearrangement */}
                          {q?.sentences && typeof q.sentences === 'object' && (
                             <div className="space-y-1 bg-[#121214] px-3 py-2 rounded-lg border border-zinc-850 text-xs text-zinc-400 font-mono mb-2">
                                {Object.entries(q.sentences).map(([k, val]) => (
                                   <p key={`review-s-${idx}-${k}`}>
                                      <b className="text-yellow-650">{k}:</b> <span dangerouslySetInnerHTML={{ __html: formatMathAndChem(String(val)) }} />
                                   </p>
                                ))}
                             </div>
                          )}

                          {/* Render multiple choice options with correctness/incorrectness indicators */}
                          <div className="grid grid-cols-1 gap-2.5 pt-1">
                             {reviewOpts.map((optText: string, optIdx: number) => {
                                let cardStyle = "border rounded-xl px-4 py-2.5 text-xs transition-colors ";
                                let pillText = "";

                                if (optIdx === correctIdx) {
                                  cardStyle += "bg-emerald-500/10 border-emerald-500 text-emerald-300 font-medium";
                                  pillText = reviewLang === 'bn' ? "সঠিক উত্তর" : "Correct Answer";
                                } else if (optIdx === chosenIdx) {
                                  cardStyle += "bg-red-500/10 border-red-500 text-red-300 font-medium";
                                  pillText = reviewLang === 'bn' ? "আপনার উত্তরটি ভুল" : "Chosen Incorrect";
                                } else {
                                  cardStyle += "bg-[#121214]/70 border-zinc-800/80 text-zinc-400";
                                }

                                return (
                                   <div key={`review-opt-${idx}-${optIdx}`} className={cardStyle}>
                                      <div className="flex justify-between items-center">
                                         <span>
                                            <b className="mr-2">{String.fromCharCode(65 + optIdx)}.</b> 
                                            <span dangerouslySetInnerHTML={{ __html: formatMathAndChem(optText) }} />
                                         </span>
                                         {pillText && (
                                            <span className={`text-[8px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded shadow-sm ${
                                               optIdx === correctIdx ? 'bg-emerald-500 text-zinc-950' : 'bg-red-500 text-white font-bold'
                                            }`}>
                                               {pillText}
                                            </span>
                                         )}
                                      </div>
                                   </div>
                                )
                             })}
                          </div>

                          {/* Indication of the correct sequence for sentence rearrangement */}
                          {q?.sentences && correctOptionText && (
                             <div className="mt-3 bg-emerald-500/10 border-l-2 border-emerald-500 p-3 rounded-r-xl text-xs">
                                <span className="font-bold text-[9px] uppercase tracking-wider text-emerald-400 block mb-0.5">Correct Sequence / সঠিক ক্রম</span>
                                <p className="font-mono text-zinc-200 font-bold" dangerouslySetInnerHTML={{ __html: formatMathAndChem(correctOptionText) }} />
                             </div>
                          )}

                          {/* Render detailed explanation */}
                          {reviewExpl && reviewExpl.trim() && (
                             <div className="bg-yellow-600/10 border-l-2 border-yellow-600 p-4 rounded-r-xl mt-3 text-xs text-zinc-300 leading-relaxed text-justify">
                                <h4 className="font-bold uppercase text-[8px] tracking-wider text-yellow-500 mb-1">
                                   Explanation / ব্যাখ্যা
                                </h4>
                                <div dangerouslySetInnerHTML={{ __html: formatMathAndChem(reviewExpl) }} />
                             </div>
                          )}
                       </div>
                    )
                 })}
              </div>
           </div>
        </div>
     );
  }

  // SCREEN 3: Active Quiz Area (SSC-Style) - Returned as default
  return (
    <div className={`flex flex-col bg-[#121214] text-zinc-100 font-sans select-none overflow-x-hidden ${passage ? 'h-[100dvh]' : 'min-h-screen'} ${isForcedLandscape ? 'force-landscape-active' : ''}`} onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
       <style dangerouslySetInnerHTML={{__html: `
          .serif { font-family: 'Georgia', serif; }
          ::-webkit-scrollbar { width: 4px; }
          ::-webkit-scrollbar-track { background: transparent; }
          ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.1); border-radius: 99px; }
          ::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.2); }

          @media (orientation: landscape) and (max-width: 1024px) {
            .quiz-passage-panel {
              width: 48% !important;
              flex-shrink: 0 !important;
              border-right: 1px solid rgba(63,63,70,0.6) !important;
              border-bottom: none !important;
              overflow-y: auto !important;
              max-height: none !important;
            }
            .quiz-question-panel {
              flex: 1 !important;
              flex-direction: column !important;
              overflow: hidden !important;
              max-height: none !important;
              height: 100% !important;
            }
            .quiz-scroll-zone {
              flex: 1 !important;
              overflow-y: auto !important;
            }
            .quiz-nav-bar {
              flex-shrink: 0 !important;
              margin-top: auto !important;
            }
            .quiz-outer-main {
              flex-direction: row !important;
              height: calc(100vh - 50px) !important;
              overflow: hidden !important;
            }
          }
       `}} />

       {/* Security Watermark */}
       <div className="pointer-events-none fixed flex flex-col items-center justify-center opacity-[0.02] dark:opacity-[0.03] w-full h-full z-0 transform -rotate-45" style={{ top: 0, left: 0 }}>
          {Array.from({ length: 15 }).map((_, i) => (
             <div key={i} className="text-4xl font-black whitespace-nowrap mb-12 select-none">
                {user?.fullName || user?.displayName} • {user?.email} • {user?.phone}
             </div>
          ))}
       </div>

       {/* Header */}
       <header className="bg-[#1c1c1f] border-b border-zinc-800/80 px-4 py-2 landscape:py-1.5 flex items-center justify-between sticky top-0 z-10 shadow-lg relative">
          <div>
             <h2 className="serif text-sm landscape:text-xs font-bold text-white tracking-tight leading-tight line-clamp-1">{exam.title}</h2>
             <span className="text-[8px] uppercase tracking-wider text-zinc-500 font-bold hidden landscape:hidden sm:block">
                {(user as any)?.fullName || user?.displayName || 'Attendee'}
             </span>
          </div>
          
          <div className="flex items-center gap-3">
             {/* Exit Preview button for Admin */}
             {isPreview && (
                <button 
                  type="button"
                  onClick={onBack}
                  className="text-[10px] landscape:text-[9px] flex items-center gap-1 px-2.5 py-1 landscape:px-2 landscape:py-0.5 bg-red-650 hover:bg-red-700 text-white font-bold uppercase rounded-md transition-all border-none cursor-pointer shadow-sm"
                  title="Exit Preview / প্রিভিউ বন্ধ করুন"
                >
                  ✕ Exit Preview
                </button>
             )}

             {/* Landscape simulation button */}
             <button 
               type="button"
               onClick={() => setIsForcedLandscape(!isForcedLandscape)}
               className="text-[10px] landscape:text-[9px] flex items-center gap-1 px-2 py-1 landscape:px-1.5 landscape:py-0.5 bg-yellow-500 hover:bg-yellow-400 text-zinc-950 font-bold uppercase rounded-md transition-all border-none cursor-pointer"
               title="Rotate Screen / স্ক্রিন ঘোরান"
             >
               <RotateCw className="w-3 h-3" />
               <span className="hidden sm:inline">Rotate</span>
             </button>

             {/* Language Toggler */}
             {isBilingual && (
                <div className="flex items-center gap-0.5 bg-zinc-900 p-0.5 rounded-md border border-zinc-800">
                   <button 
                     onClick={() => setLang('en')} 
                     className={`px-1.5 py-0.5 text-[9px] font-bold uppercase rounded transition-colors border-none cursor-pointer ${lang === 'en' ? 'bg-zinc-800 text-white' : 'text-zinc-500'}`}
                   >
                     EN
                   </button>
                   <button 
                     onClick={() => setLang('bn')} 
                     className={`px-1.5 py-0.5 text-[9px] font-bold uppercase rounded transition-colors border-none cursor-pointer ${lang === 'bn' ? 'bg-zinc-800 text-white' : 'text-zinc-500'}`}
                   >
                     বাং
                   </button>
                </div>
             )}

             {/* Dynamic Timer Box */}
             <div className="flex items-center gap-1 px-2 py-1 landscape:px-1.5 landscape:py-0.5 rounded-full bg-red-950/40 border border-red-900/50 text-red-400 font-mono text-[11px] landscape:text-[10px] font-bold leading-none animate-pulse">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
                <span>
                  {Math.floor(timeLeft / 3600) > 0 
                     ? `${Math.floor(timeLeft / 3600)}:${Math.floor((timeLeft % 3600) / 60).toString().padStart(2, '0')}:${(timeLeft % 60).toString().padStart(2, '0')}` 
                     : `${Math.floor(timeLeft / 60).toString().padStart(2, '0')}:${(timeLeft % 60).toString().padStart(2, '0')}`
                  }
                </span>
             </div>
          </div>
       </header>

       {/* Grid Layout (Passage, Questions, Desktop Sidebar Palette) */}
       <main className={`quiz-outer-main relative z-10 w-full max-w-7xl mx-auto ${passage ? 'flex-1 flex flex-col overflow-hidden lg:grid lg:grid-cols-12 lg:gap-6 lg:p-6' : 'flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 p-4 md:p-6'}`}>
          {/* Optional Passage container */}
          {passage && (
             <div className="quiz-passage-panel flex-1 overflow-y-auto bg-[#1c1c1f] border-b border-zinc-800/80 p-4 lg:col-span-4 lg:flex-none lg:border-b-0 lg:border lg:rounded-2xl lg:shadow-lg lg:p-6 lg:max-h-[calc(100vh-160px)]">
                <span className="text-[9px] uppercase tracking-widest text-[#eab308] font-black block mb-2">Passage</span>
                 <div className="space-y-3">
                    {formatPassageText(passage).map((para, pIdx) => (
                       <p key={pIdx} className="serif text-[11px] text-zinc-300 leading-relaxed text-justify indent-4 lg:text-sm lg:indent-6">
                          {para}
                       </p>
                    ))}
                 </div>
             </div>
          )}

          {/* Active Question Render panel */}
          <div className={`quiz-question-panel flex flex-col overflow-hidden ${passage ? 'flex-shrink-0 max-h-[52%] lg:flex-none lg:col-span-5 lg:max-h-[calc(100vh-160px)]' : 'flex-1 lg:col-span-9'} lg:space-y-6 lg:justify-between`}>
             <div className={`flex flex-col overflow-hidden ${passage ? 'flex-1' : ''} lg:bg-[#1c1c1f] lg:border lg:border-zinc-800 lg:p-6 lg:md:p-8 lg:rounded-2xl lg:shadow-lg lg:space-y-6`}>
                <div className={`quiz-scroll-zone ${passage ? 'flex-1 overflow-y-auto px-4 pt-3 lg:px-0 lg:pt-0' : ''}`}>
                   <div className="flex items-center justify-between border-b border-zinc-800/60 pb-2 mb-1">
                      <span className="text-[9px] uppercase font-bold tracking-widest text-[#eab308]">
                         Q {currentIdx + 1}/{questions.length}
                      </span>
                      <span className="text-[8px] font-mono text-zinc-505 bg-zinc-900/80 px-1.5 py-0.5 border border-zinc-800 rounded tracking-wide">
                         MCQ
                      </span>
                   </div>

                   {/* Cloze Test blanket helper */}
                   {((exam.examType as any) === 'Cloze' || exam.examType === 'Cloze Test') && (activeQuestion as any).blank_num && (
                      <div className="text-xs text-yellow-500/80 bg-yellow-500/5 border border-yellow-500/10 p-3 rounded-lg font-bold mb-3">
                        🎯 Select correct option to fill blank position <b>{(activeQuestion as any).blank_num}</b> in the left-hand passage.
                      </div>
                   )}

                   {/* Question statement */}
                   <p 
                      className={`text-white font-medium leading-snug whitespace-pre-wrap text-left ${passage ? 'text-[11px] lg:text-base' : 'text-base sm:text-lg leading-relaxed'}`}
                      dangerouslySetInnerHTML={{ __html: formatMathAndChem(qText) }}
                   />

                   {/* Question Diagram / Image */}
                   {(activeQuestion?.image || activeQuestion?.imageUrl) && (
                      <div className="my-3 flex justify-center items-center bg-white p-2 rounded-xl border border-zinc-700 shadow-md max-w-sm sm:max-w-md mx-auto">
                        <img 
                          src={activeQuestion.image || activeQuestion.imageUrl} 
                          alt="Question Diagram" 
                          className="max-h-60 max-w-full object-contain rounded"
                        />
                      </div>
                   )}

                   {/* Parajumble sentences grid */}
                   {activeQuestion?.sentences && typeof activeQuestion.sentences === 'object' && (
                      <div className="space-y-2 bg-[#121214] p-4 rounded-xl border border-zinc-800 text-xs text-zinc-300 leading-relaxed font-mono my-3">
                         {Object.entries(activeQuestion.sentences).map(([key, value]) => (
                            <div key={`pj-${currentIdx}-${key}`} className="flex items-start gap-1.5 text-left">
                               <b className="text-yellow-650 mr-1 shrink-0">{key}:</b> 
                               <span dangerouslySetInnerHTML={{ __html: formatMathAndChem(String(value)) }} />
                            </div>
                         ))}
                      </div>
                   )}

                   {/* Option selection card lists */}
                   <div className={`grid grid-cols-1 pt-1 ${passage ? 'gap-[6px] lg:gap-3' : 'gap-3 pt-2'}`}>
                      {opts.map((opt: string, optIdx: number) => {
                         const isSelected = userAnswers[currentIdx] === optIdx;
                         return (
                            <div 
                              key={`opt-${currentIdx}-${optIdx}`}
                              onClick={() => selectOption(optIdx)}
                              className={`border cursor-pointer transition-all select-none flex items-start justify-between ${
                                 passage 
                                   ? 'rounded-lg px-3 py-[5px] text-[11px] font-medium lg:rounded-xl lg:px-4 lg:py-3 lg:text-sm' 
                                   : 'rounded-xl px-4 py-3 text-sm font-medium'
                              } ${
                                isSelected 
                                  ? 'bg-yellow-500/10 border-yellow-500 text-white font-semibold shadow-[0_0_10px_rgba(234,179,8,0.15)]' 
                                  : 'bg-[#18181b]/60 hover:bg-[#27272a] border-zinc-800/80 text-zinc-400'
                              }`}
                            >
                               <span className="text-left flex items-start gap-1.5">
                                  <b className={`flex-shrink-0 ${passage ? 'text-[10px]' : ''} ${isSelected ? 'text-yellow-400' : 'text-zinc-505'}`}>
                                     {String.fromCharCode(65 + optIdx)}.
                                  </b> 
                                  <span dangerouslySetInnerHTML={{ __html: formatMathAndChem(opt) }} />
                               </span>
                               {isSelected && (
                                  <span className="text-[10px] uppercase font-bold text-yellow-400 tracking-wider">
                                     Selected
                                  </span>
                               )}
                            </div>
                         )
                      })}
                   </div>
                </div>
             </div>

             {/* Bottom Navigation — always visible, always one line */}
             <div className={`quiz-nav-bar flex-shrink-0 flex flex-nowrap items-center gap-1.5 border-t border-zinc-800/80 px-3 py-2 bg-[#121214] lg:px-0 lg:py-0 lg:pt-4 lg:bg-transparent lg:gap-3 landscape:py-1`}>
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={prevQuestion}
                  disabled={currentIdx === 0}
                  title="পূর্ববর্তী প্রশ্ন (Previous Question)"
                  className="px-2.5 py-1.5 text-[10px] lg:px-4 lg:py-2.5 lg:text-xs bg-yellow-500 hover:bg-yellow-400 active:bg-yellow-600 text-zinc-950 uppercase tracking-wide font-black rounded-lg transition-all border border-yellow-400 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed whitespace-nowrap shadow-sm"
                >
                  <span className="hidden sm:inline">← Previous</span>
                  <span className="sm:hidden">← Prev</span>
                </button>
                <button
                  type="button"
                  onClick={nextAndReview}
                  title="পর্যালোচনার জন্য চিহ্নিত করুন এবং পরবর্তী প্রশ্নে যান (Mark for Preview & Next)"
                  className="px-2.5 py-1.5 text-[10px] lg:px-4 lg:py-2.5 lg:text-xs bg-zinc-900 border border-violet-400 hover:bg-zinc-800 text-violet-300 uppercase tracking-wide font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap shadow-sm"
                >
                  <span className="hidden sm:inline">Preview & Next ⚑</span>
                  <span className="sm:hidden">Preview ⚑</span>
                </button>
                <button
                  type="button"
                  onClick={saveAndNext}
                  title={currentIdx === questions.length - 1 ? 'পরীক্ষা জমা দিন (Submit Exam)' : 'সংরক্ষণ করুন এবং পরবর্তী প্রশ্নে যান (Save & Next)'}
                  className="px-3 py-1.5 text-[10px] lg:px-6 lg:py-2.5 lg:text-xs bg-zinc-900 hover:bg-zinc-800 text-green-400 uppercase tracking-wide font-bold rounded-lg transition-all cursor-pointer border border-green-500 whitespace-nowrap shadow-sm"
                >
                  {currentIdx === questions.length - 1 ? 'Submit ✓' : 'Save & Next →'}
                </button>
             </div>
          </div>


          {/* Desktop Palette Panel column */}
          <div className="hidden lg:block lg:col-span-3 bg-[#1c1c1f] border border-zinc-800 p-5 rounded-2xl shadow-lg h-max max-h-[calc(100vh-160px)] overflow-y-auto sticky top-24 space-y-6">
             <h3 className="text-[10px] uppercase tracking-widest font-bold text-zinc-400 border-b border-zinc-800/80 pb-2">
                🧭 Question Palette
             </h3>
             <div className="grid grid-cols-4 xl:grid-cols-5 gap-2.5 pb-4 border-b border-zinc-800/80">
                {questions.map((_, idx) => {
                   const isCurrent = idx === currentIdx;
                   const state = questionStates[idx] || 'unvisited';
                   
                   let stateClasses = "bg-[#111113] text-zinc-500 border border-zinc-800 hover:border-zinc-700 hover:text-zinc-200";
                   if (state === 'saved') {
                     stateClasses = "bg-green-700 text-white border-green-800 font-bold";
                   } else if (state === 'skipped') {
                     stateClasses = "bg-red-700 text-white border-red-800 font-bold";
                   } else if (state === 'review_unanswered') {
                     stateClasses = "bg-orange-500 text-white border-orange-600 font-bold";
                   } else if (state === 'review_answered') {
                     stateClasses = "bg-violet-700 text-white border-violet-800 font-bold";
                   }

                   const ringClass = isCurrent ? "ring-2 ring-offset-2 ring-offset-[#1c1c1f] ring-yellow-500 text-white scale-105 font-black" : "";

                   return (
                      <button 
                        key={`palette-btn-${idx}`}
                        onClick={() => jumpToQuestion(idx)}
                        className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold transition-all cursor-pointer border-none ${stateClasses} ${ringClass}`}
                      >
                         {idx + 1}
                      </button>
                   )
                })}
             </div>

             {/* Legends definition list */}
             <div className="space-y-2 text-[10px] text-zinc-400 pb-2">
                <span className="block font-bold uppercase tracking-wider text-zinc-505">Legend Info</span>
                <div className="grid grid-cols-2 gap-2">
                   <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-green-700"></span><span>Saved</span></div>
                   <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-red-700"></span><span>Skipped</span></div>
                   <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-orange-500"></span><span>Review</span></div>
                   <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-violet-700"></span><span>Ans & Rev</span></div>
                   <div className="flex items-center gap-1.5 col-span-2"><span className="w-3 h-3 rounded-full bg-[#111113] border border-zinc-800"></span><span>Unvisited</span></div>
                </div>
             </div>

             <div className="pt-4 border-t border-zinc-800">
                <button 
                  onClick={() => setShowSubmitConfirm(true)}
                  className="w-full py-2.5 bg-red-800 hover:bg-red-900 border-none text-white text-xs uppercase tracking-widest font-bold rounded-xl transition-all cursor-pointer text-center shadow-md"
                >
                   Submit Exam
                </button>
             </div>
          </div>
       </main>

       {/* Mobile Drag Indicator Handle */}
       <button 
         onClick={() => setMobileDrawerOpen(true)}
         className="lg:hidden fixed right-0 top-1/2 -translate-y-1/2 bg-yellow-500 text-zinc-950 py-4 px-1.5 rounded-l-xl shadow-lg border-none flex flex-col items-center gap-1 z-30 opacity-80 hover:opacity-100 transition-opacity cursor-pointer"
       >
         <span className="text-[8px] uppercase tracking-widest font-black [writing-mode:vertical-lr] text-center rotate-180 mb-0.5 select-none">palette</span>
         <span className="text-[10px]">◀</span>
       </button>

       {/* Mobile Drawer Slide sheet panel */}
       <div 
         className={`fixed inset-y-0 right-0 z-50 w-72 bg-[#1c1c1f] shadow-2xl transform transition-transform duration-300 ease-in-out border-l border-zinc-800 flex flex-col lg:hidden text-zinc-100 ${
            mobileDrawerOpen ? 'translate-x-0' : 'translate-x-full'
         }`}
       >
          <div className="p-4 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/50">
             <h3 className="text-[10px] uppercase tracking-widest font-black text-zinc-400">🧭 Questions list</h3>
             <button 
               onClick={() => setMobileDrawerOpen(false)}
               className="p-1 px-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-none font-bold text-xs rounded-lg cursor-pointer"
             >
                ✕ Close
             </button>
          </div>
          <div className="flex-1 p-5 grid grid-cols-5 gap-2.5 content-start overflow-y-auto bg-[#121214]">
             {questions.map((_, idx) => {
                const isCurrent = idx === currentIdx;
                const state = questionStates[idx] || 'unvisited';
                
                let stateClasses = "bg-[#111113] text-zinc-500 border border-zinc-800 hover:border-zinc-700 hover:text-zinc-200";
                if (state === 'saved') {
                  stateClasses = "bg-green-700 text-white border-green-800 font-bold";
                } else if (state === 'skipped') {
                  stateClasses = "bg-red-700 text-white border-red-800 font-bold";
                } else if (state === 'review_unanswered') {
                  stateClasses = "bg-orange-500 text-white border-orange-600 font-bold";
                } else if (state === 'review_answered') {
                  stateClasses = "bg-violet-700 text-white border-violet-800 font-bold";
                }

                const ringClass = isCurrent ? "ring-2 ring-offset-2 ring-offset-[#1c1c1f] ring-yellow-500 text-white scale-105 font-black" : "";

                return (
                   <button 
                     key={`mb-palette-${idx}`}
                     onClick={() => {
                        jumpToQuestion(idx);
                        setMobileDrawerOpen(false);
                     }}
                     className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-semibold transition-all cursor-pointer border-none ${stateClasses} ${ringClass}`}
                   >
                      {idx + 1}
                   </button>
                )
             })}
          </div>
          <div className="p-4 bg-zinc-950 border-t border-zinc-850 text-[10px] text-zinc-400 space-y-2">
             <span className="block font-bold tracking-wider uppercase text-zinc-505">Legend Info</span>
             <div className="grid grid-cols-2 gap-2">
                <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-green-700"></span><span>Saved</span></div>
                <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-red-700"></span><span>Skipped</span></div>
                <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-orange-500"></span><span>Review</span></div>
                <div className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-violet-700"></span><span>Ans & Rev</span></div>
             </div>
          </div>
          <div className="p-4 bg-zinc-950 border-t border-zinc-850">
             <button 
               onClick={() => {
                  setMobileDrawerOpen(false);
                  setShowSubmitConfirm(true);
               }}
               className="w-full py-3 bg-red-800 hover:bg-red-900 border-none text-white text-[11px] uppercase tracking-widest font-black rounded-xl transition-all cursor-pointer shadow-md"
             >
                Submit Exam
             </button>
          </div>
       </div>

       {/* Mobile drawer backdrop screen overlay */}
       {mobileDrawerOpen && (
          <div 
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-black/60 z-40 transition-opacity duration-300 ease-in-out lg:hidden"
          />
       )}

       {/* Submit Statistics Gatekeeper confirmation modal */}
       {showSubmitConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
             <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setShowSubmitConfirm(false)} />
             <div className="relative max-w-sm w-full bg-[#1c1c1f] border border-zinc-800 p-6 rounded-2xl shadow-2xl text-center space-y-5 transform transition-transform duration-300">
                <div className="mx-auto w-12 h-12 rounded-full bg-yellow-500/10 border border-yellow-500/20 flex items-center justify-center text-yellow-500 text-lg">
                   ⚠️
                </div>
                <div className="space-y-1">
                   <h3 className="serif text-lg font-bold text-white uppercase">Submit Your Assessment?</h3>
                   <p className="text-xs text-zinc-400 leading-normal">
                     পরীক্ষাটি কি চূড়ান্তভাবে জমা দিতে চান? সাবমিট করার পর উত্তর আর পরিবর্তন করা সম্ভব হবে না।
                   </p>
                </div>
                
                {/* Statistics panel in modal */}
                <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-center">
                   <div>
                      <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Answered</span>
                      <span className="text-sm font-bold text-emerald-400">{submitStats.answered}</span>
                   </div>
                   <div>
                      <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Review</span>
                      <span className="text-sm font-bold text-blue-400">{submitStats.review}</span>
                   </div>
                   <div>
                      <span className="block text-[8px] uppercase text-zinc-500 font-bold tracking-wider">Unvisited</span>
                      <span className="text-sm font-bold text-zinc-500">{submitStats.unvisited}</span>
                   </div>
                </div>
                
                <div className="grid grid-cols-2 gap-3 pt-2">
                   <button 
                     onClick={() => setShowSubmitConfirm(false)}
                     className="py-2.5 px-4 bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-300 text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer"
                   >
                      Cancel
                   </button>
                   <button 
                     onClick={() => {
                        setShowSubmitConfirm(false);
                        handleComplete(userAnswers);
                     }}
                     className="py-2.5 px-4 bg-sky-500 hover:bg-sky-600 text-zinc-950 text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer border-none shadow-md"
                   >
                      Yes, Submit
                   </button>
                </div>
             </div>
          </div>
       )}

        {/* Submitting Result Loading Overlay */}
        {submittingResult && (
           <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center p-4 bg-black/90 backdrop-blur-sm">
              <div className="space-y-4 text-center">
                 <div className="relative w-16 h-16 mx-auto">
                    <div className="absolute inset-0 border-4 border-zinc-800 rounded-full"></div>
                    <div className="absolute inset-0 border-4 border-yellow-500 rounded-full border-t-transparent animate-spin"></div>
                 </div>
                 <div className="space-y-1">
                    <h3 className="serif text-lg font-bold text-white uppercase tracking-wider">Submitting Exam...</h3>
                    <p className="text-xs text-zinc-400">
                       আপনার উত্তরপত্র জমা দেওয়া হচ্ছে, দয়া করে অপেক্ষা করুন...
                    </p>
                    <p className="text-[10px] text-zinc-550 font-medium">
                       Do not close the browser or refresh the page.
                    </p>
                 </div>
              </div>
           </div>
        )}

        {/* Submission Error Retry Overlay */}
        {submissionError && (
           <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-black/95 backdrop-blur-md" />
              <div className="relative max-w-md w-full bg-[#1c1c1f] border-2 border-red-950 p-6 rounded-2xl shadow-2xl text-center space-y-6">
                 <div className="mx-auto w-16 h-16 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-500 text-3xl">
                    ⚠️
                 </div>
                 <div className="space-y-2">
                    <h3 className="serif text-xl font-bold text-white uppercase tracking-tight">Submission Failed / সাবমিশন ব্যর্থ হয়েছে</h3>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                       আপনার ইন্টারনেট সংযোগ দুর্বল হওয়ার কারণে অথবা সার্ভারে ত্রুটির কারণে পরীক্ষার ফলাফল জমা দেওয়া যায়নি। তবে আপনার সকল উত্তর সুরক্ষিত আছে।
                    </p>
                    <div className="bg-[#121214] p-3 rounded-xl border border-zinc-800 text-left space-y-1 my-3">
                       <span className="block text-[9px] uppercase font-bold text-zinc-500 tracking-wider">Technical Details:</span>
                       <code className="block text-[10px] text-red-400 font-mono break-all leading-normal">
                          {submissionError}
                       </code>
                    </div>
                    <p className="text-[11px] text-yellow-500 font-semibold">
                       অনুগ্রহ করে পুনরায় সাবমিট করতে নিচের বাটনে ক্লিক করুন।
                    </p>
                 </div>
                 
                 <div className="grid grid-cols-1 gap-3 pt-2">
                    <button 
                      onClick={() => handleComplete(userAnswers)}
                      className="w-full py-3 bg-yellow-500 hover:bg-yellow-600 text-zinc-950 text-xs font-black uppercase tracking-widest rounded-xl transition-all cursor-pointer border-none shadow-md flex items-center justify-center gap-2"
                    >
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      Retry Submit / পুনরায় জমা দিন
                    </button>
                    
                    <button 
                      onClick={() => {
                         setSubmissionError(null);
                      }}
                      className="w-full py-2.5 bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer"
                    >
                       Back to Exam / পরীক্ষায় ফিরে যান
                    </button>
                 </div>
              </div>
           </div>
        )}

        {/* Custom Tab Switch Warning Modal */}
        {showTabWarning && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
            <div className="bg-[#1c1c1f] border-2 border-yellow-500 rounded-2xl p-6 max-w-sm w-full shadow-2xl text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-yellow-500/20 text-yellow-500 flex items-center justify-center mx-auto text-2xl font-bold">
                ⚠️
              </div>
              <h3 className="serif text-xl font-black text-white uppercase">
                সতর্কতা
              </h3>
              <p className="text-xs text-zinc-300 font-semibold leading-relaxed">
                পরীক্ষা চলাকালীন অন্য ট্যাবে বা অ্যাপে যাওয়া নিষেধ। এই ধরনের কার্যকলাপ রেকর্ড করা হচ্ছে।
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowTabWarning(false)}
                  className="w-full py-3 bg-yellow-600 hover:bg-yellow-700 text-white font-bold rounded-xl text-xs uppercase tracking-wider transition-colors border-none cursor-pointer"
                >
                  আমি বুঝতে পেরেছি
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Custom Confirmation Modal when leaving active exam */}
        {showLeaveConfirm && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
            <div className="bg-[#1c1c1f] border-2 border-red-600 rounded-2xl p-6 max-w-sm w-full shadow-2xl text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-red-500/20 text-red-500 flex items-center justify-center mx-auto text-2xl font-bold">
                ⚠️
              </div>
              <h3 className="serif text-xl font-black text-white uppercase">
                পরীক্ষা ছেড়ে বেরোবে?
              </h3>
              <p className="text-xs text-zinc-300 font-semibold leading-relaxed">
                পরীক্ষা চলাকালীন বেরোলে আপনার দেওয়া উত্তর কিন্তু জমা হবে না। আপনি কি নিশ্চিতভাবে পরীক্ষা ছেড়ে বেরোতে চান?
              </p>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowLeaveConfirm(false)}
                  className="flex-1 py-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold rounded-xl text-xs uppercase tracking-wider transition-colors border-none cursor-pointer"
                >
                  না, পরীক্ষা দেব
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLeaveConfirm(false);
                    onBack();
                  }}
                  className="flex-1 py-3 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs uppercase tracking-wider transition-colors border-none cursor-pointer"
                >
                  হ্যাঁ, বেরোব
                </button>
              </div>
            </div>
          </div>
        )}

    </div>
  );
}
