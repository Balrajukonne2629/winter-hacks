import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  Flame,
  Loader2,
  Mic,
  ScrollText,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import Sidebar, { recipeCounts } from './components/Sidebar.jsx';
import PipelineStepper from './components/PipelineStepper.jsx';
import RecipeView from './components/RecipeView.jsx';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const apiUrl = (path) => `${API_BASE}${path}`;
const BACKEND_HINT = API_BASE
  ? `Could not reach the backend API (${API_BASE}). Check that the endpoint is live and CORS allows this origin.`
  : 'Confirm the Flask backend is running on http://127.0.0.1:5000 and retry.';

const INITIAL_STEPS = [
  { id: 's3', label: 'Amazon S3', detail: 'Audio storage' },
  { id: 'transcribe', label: 'Amazon Transcribe', detail: 'hi-IN / en-IN' },
  { id: 'bedrock', label: 'Strands Agent', detail: 'Extract vague cues' },
  { id: 'ddb', label: 'DynamoDB', detail: 'AndaazSeRecipes' },
];

function formatTimer(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

async function safeReadJson(res) {
  try {
    return await res.json();
  } catch {
    return { error: `Unexpected server response (HTTP ${res.status}).` };
  }
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [recipes, setRecipes] = useState([]);
  const [selectedRecipe, setSelectedRecipe] = useState(null);
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [pipeline, setPipeline] = useState(
    INITIAL_STEPS.map((s) => ({ ...s, status: 'idle', note: '' })),
  );
  const [showPipeline, setShowPipeline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);

  const [draftQuantities, setDraftQuantities] = useState({});
  const [confirmingId, setConfirmingId] = useState(null);

  // Mic recording
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const fileInputRef = useRef(null);

  // Direct Hinglish transcript / dictation drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [manualTranscript, setManualTranscript] = useState('');
  const [dishHint, setDishHint] = useState('');
  const [dictating, setDictating] = useState(false);
  const recognitionRef = useRef(null);
  const transcriptInputRef = useRef(null);

  const openTranscriptDrawer = useCallback(() => {
    setDrawerOpen(true);
    setTimeout(() => transcriptInputRef.current?.focus(), 60);
  }, []);

  const updateStep = useCallback((id, status, note = '') => {
    setPipeline((prev) =>
      prev.map((step) => (step.id === id ? { ...step, status, note } : step)),
    );
  }, []);

  const resetPipeline = useCallback(() => {
    setPipeline(INITIAL_STEPS.map((s) => ({ ...s, status: 'idle', note: '' })));
    setShowPipeline(true);
    setErrorBanner(null);
  }, []);

  const seedDrafts = useCallback((recipe) => {
    const next = {};
    for (const ing of recipe?.ingredients || []) {
      if (ing.isVague) {
        next[ing.id] = ing.confirmed
          ? ing.quantity || ing.suggestedRange || ''
          : ing.suggestedRange || ing.quantity || '';
      }
    }
    setDraftQuantities(next);
  }, []);

  const selectRecipe = useCallback(
    (recipe) => {
      setSelectedRecipe(recipe);
      seedDrafts(recipe);
    },
    [seedDrafts],
  );

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/health'));
      const data = await safeReadJson(res);
      setHealth(data);
    } catch (err) {
      setHealth({ status: 'offline', error: err.message });
    }
  }, []);

  const fetchRecipes = useCallback(
    async (keepSelection = true) => {
      setLoadingRecipes(true);
      try {
        const res = await fetch(apiUrl('/api/recipes'));
        const data = await safeReadJson(res);
        if (!res.ok) throw new Error(data.error || 'Failed to load recipes');
        const list = data.recipes || [];
        setRecipes(list);
        if (!keepSelection && list.length > 0) {
          selectRecipe(list[0]);
        } else if (keepSelection && selectedRecipe) {
          const updated = list.find((r) => r.recipeId === selectedRecipe.recipeId);
          if (updated) selectRecipe(updated);
        } else if (!selectedRecipe && list.length > 0) {
          selectRecipe(list[0]);
        }
      } catch (err) {
        setErrorBanner({
          title: 'Could not load saved recipes',
          message: err.message,
          hint: BACKEND_HINT,
        });
      } finally {
        setLoadingRecipes(false);
      }
    },
    [selectRecipe, selectedRecipe],
  );

  useEffect(() => {
    fetchHealth();
    fetchRecipes(false);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recognitionRef.current) recognitionRef.current.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runAudioPipeline = async (fileBlob, filename) => {
    setBusy(true);
    resetPipeline();
    updateStep('s3', 'active', `Uploading ${filename}`);
    try {
      const form = new FormData();
      form.append('file', fileBlob, filename);

      const uploadRes = await fetch(apiUrl('/api/upload'), { method: 'POST', body: form });
      const uploadData = await safeReadJson(uploadRes);

      if (!uploadRes.ok) {
        if (uploadData.s3Key) {
          updateStep('s3', 'done', uploadData.s3Key);
          updateStep('transcribe', 'error', uploadData.code || `HTTP ${uploadRes.status}`);
        } else {
          updateStep('s3', 'error', uploadData.code || uploadData.error || 'Upload failed');
        }
        setErrorBanner({
          title:
            uploadData.code === 'TRANSCRIBE_ACCESS_DENIED'
              ? 'Audio saved to S3; Amazon Transcribe is blocked by plan SCP'
              : 'Audio upload or transcription failed',
          code: uploadData.code,
          message: uploadData.error,
          hint: uploadData.hint,
          s3Key: uploadData.s3Key,
          canOpenDrawer: uploadData.code === 'TRANSCRIBE_ACCESS_DENIED',
        });
        return;
      }

      updateStep('s3', 'done', uploadData.s3Key);
      updateStep('transcribe', 'done', uploadData.jobName);
      updateStep('bedrock', 'active', 'Extracting Hinglish recipe…');

      const extractRes = await fetch(apiUrl('/api/extract'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: uploadData.transcript,
          s3Key: uploadData.s3Key,
          transcribeJob: uploadData.jobName,
          dishHint: dishHint.trim() || undefined,
        }),
      });
      const recipe = await safeReadJson(extractRes);
      if (!extractRes.ok) {
        updateStep('bedrock', 'error', recipe.code || `HTTP ${extractRes.status}`);
        setErrorBanner({
          title: 'Bedrock extraction failed',
          code: recipe.code,
          message: recipe.error,
          hint: recipe.hint,
        });
        return;
      }

      const activeLabel = recipe.modelId || recipe.bedrockModel || health?.modelId || health?.model || 'Nova Lite';
      updateStep('bedrock', 'done', activeLabel);
      updateStep('ddb', 'done', recipe.recipeId);
      selectRecipe(recipe);
      setRecipes((prev) => [recipe, ...prev.filter((r) => r.recipeId !== recipe.recipeId)]);
    } catch (err) {
      updateStep('s3', 'error', 'Network error');
      setErrorBanner({
        title: 'Could not reach backend',
        message: err.message,
        hint: BACKEND_HINT,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    runAudioPipeline(file, file.name);
    e.target.value = '';
  };

  const startRecording = async () => {
    setErrorBanner(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorBanner({
        title: 'Microphone recording unavailable',
        message: 'This browser context does not support MediaRecorder.',
        hint: 'Upload an audio file instead, or open the Hinglish transcript drawer.',
        canOpenDrawer: true,
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        if (blob.size > 0) {
          runAudioPipeline(blob, `dadi-recording-${Date.now()}.webm`);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch (err) {
      setErrorBanner({
        title: 'Microphone permission denied',
        message: err.message,
        hint: 'Allow microphone access in your browser, upload an audio file, or paste Hinglish text.',
        canOpenDrawer: true,
      });
    }
  };

  const stopRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const handleDemoExtract = async () => {
    setBusy(true);
    resetPipeline();
    updateStep('s3', 'skipped', 'Built-in commentary');
    updateStep('transcribe', 'skipped', 'Demo transcript');
    updateStep('bedrock', 'active', 'Running Strands Agent…');
    try {
      const res = await fetch(apiUrl('/api/demo-extract'), { method: 'POST' });
      const data = await safeReadJson(res);
      if (!res.ok) {
        updateStep('bedrock', 'error', data.code || `HTTP ${res.status}`);
        setErrorBanner({
          title: 'Bedrock extraction unavailable',
          code: data.code,
          message: data.error,
          hint: data.hint,
        });
        return;
      }
      const activeLabel = data.modelId || data.bedrockModel || health?.modelId || health?.model || 'Nova Lite';
      updateStep('bedrock', 'done', activeLabel);
      updateStep('ddb', 'done', data.recipeId);
      selectRecipe(data);
      setRecipes((prev) => [data, ...prev.filter((r) => r.recipeId !== data.recipeId)]);
    } catch (err) {
      updateStep('bedrock', 'error', 'Network error');
      setErrorBanner({
        title: 'Demo extraction failed',
        message: err.message,
        hint: BACKEND_HINT,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleManualExtract = async (e) => {
    e.preventDefault();
    if (!manualTranscript.trim()) return;
    setBusy(true);
    resetPipeline();
    updateStep('s3', 'skipped', 'Direct text input');
    updateStep('transcribe', 'skipped', 'Direct text input');
    updateStep('bedrock', 'active', 'Running Strands Agent…');
    try {
      const res = await fetch(apiUrl('/api/extract'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: manualTranscript.trim(),
          dishHint: dishHint.trim() || undefined,
        }),
      });
      const data = await safeReadJson(res);
      if (!res.ok) {
        updateStep('bedrock', 'error', data.code || `HTTP ${res.status}`);
        setErrorBanner({
          title: 'Bedrock extraction failed',
          code: data.code,
          message: data.error,
          hint: data.hint,
        });
        return;
      }
      const activeLabel = data.modelId || data.bedrockModel || health?.modelId || health?.model || 'Nova Lite';
      updateStep('bedrock', 'done', activeLabel);
      updateStep('ddb', 'done', data.recipeId);
      selectRecipe(data);
      setRecipes((prev) => [data, ...prev.filter((r) => r.recipeId !== data.recipeId)]);
    } catch (err) {
      updateStep('bedrock', 'error', 'Network error');
      setErrorBanner({
        title: 'Extraction request failed',
        message: err.message,
        hint: BACKEND_HINT,
      });
    } finally {
      setBusy(false);
    }
  };

  const toggleLiveDictation = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorBanner({
        title: 'Browser dictation unavailable',
        message: 'SpeechRecognition is supported in Chromium browsers (Chrome / Edge).',
        hint: 'Type or paste the Hinglish commentary directly into the box below.',
      });
      return;
    }
    if (dictating && recognitionRef.current) {
      recognitionRef.current.stop();
      setDictating(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event) => {
      let chunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        chunk += `${event.results[i][0].transcript} `;
      }
      setManualTranscript((prev) => `${prev}${prev ? ' ' : ''}${chunk.trim()}`);
    };
    rec.onerror = () => setDictating(false);
    rec.onend = () => setDictating(false);
    recognitionRef.current = rec;
    rec.start();
    setDictating(true);
  };

  const handleConfirmQuantity = async (ing) => {
    if (!selectedRecipe) return;
    const quantity = (draftQuantities[ing.id] || '').trim();
    if (!quantity) return;
    setConfirmingId(ing.id);
    setErrorBanner(null);
    try {
      const res = await fetch(apiUrl(`/api/recipes/${selectedRecipe.recipeId}/confirm`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredientId: ing.id, quantity }),
      });
      const updated = await safeReadJson(res);
      if (!res.ok) throw new Error(updated.error || 'Failed to confirm quantity');
      selectRecipe(updated);
      setRecipes((prev) =>
        prev.map((r) => (r.recipeId === updated.recipeId ? updated : r)),
      );
    } catch (err) {
      setErrorBanner({
        title: 'Could not save confirmation',
        message: err.message,
      });
    } finally {
      setConfirmingId(null);
    }
  };

  const isHealthy = health?.status === 'ok';
  const isOffline = health?.status === 'offline';

  return (
    <div className="min-h-screen flex flex-col">
      {/* Calm, single-line top bar */}
      <header className="sticky top-0 z-20 border-b border-[var(--color-hearth-line)] bg-[var(--color-hearth-bg)]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-[var(--color-hearth-line)] bg-[var(--color-hearth-surface)] text-xs font-medium text-[var(--color-cream-soft)] cursor-pointer shrink-0"
              aria-label="Open saved recipes"
            >
              <BookOpen className="h-4 w-4" />
              <span className="tabular-nums">{recipes.length}</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <Flame className="h-5 w-5 text-[var(--color-saffron)] shrink-0" />
              <span className="font-heirloom text-xl font-bold tracking-tight text-[var(--color-cream)] truncate">
                Andaaz Se
              </span>
              <span className="hidden sm:inline text-xs text-[var(--color-cream-muted)] pl-2 border-l border-[var(--color-hearth-line)]">
                WeMakeDevs &times; AWS Winter Hacks
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {health?.region && (
              <span className="hidden md:inline font-mono text-[11px] text-[var(--color-cream-muted)] px-2 py-1 rounded-md bg-[var(--color-hearth-surface)] border border-[var(--color-hearth-line)]">
                {health.region}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border ${
                isHealthy
                  ? 'bg-[var(--color-cardamom-tint)] border-[var(--color-cardamom-line)] text-[#8ee3be]'
                  : isOffline
                  ? 'bg-[var(--color-chili-tint)] border-[var(--color-chili-line)] text-[#ffb4b4]'
                  : 'bg-[var(--color-hearth-surface)] border-[var(--color-hearth-line)] text-[var(--color-cream-soft)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isHealthy
                    ? 'bg-[var(--color-cardamom)]'
                    : isOffline
                    ? 'bg-[var(--color-chili)]'
                    : 'bg-[var(--color-saffron)] animate-pulse-dot'
                }`}
              />
              {isHealthy
                ? `AWS Connected · ${health.modelProvider || 'bedrock'}`
                : isOffline
                ? 'Backend Offline'
                : 'Connecting…'}
            </span>
          </div>
        </div>
      </header>

      {/* Main layout */}
      <div className="max-w-7xl w-full mx-auto flex-1 flex gap-8 px-4 sm:px-6 py-8">
        <Sidebar
          recipes={recipes}
          selectedId={selectedRecipe?.recipeId}
          loading={loadingRecipes}
          onSelect={selectRecipe}
          onRefresh={() => fetchRecipes(true)}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        <main className="flex-1 min-w-0 space-y-10">
          {/* Capture Dock — doubles as calm editorial hero on first load */}
          <section
            aria-label="Capture family recipe"
            className="rounded-2xl border border-[var(--color-hearth-line)] bg-[var(--color-hearth-surface)] p-5 sm:p-7"
          >
            <div className="space-y-2 max-w-[60ch]">
              <h1
                className={`font-heirloom font-bold tracking-[-0.025em] text-[var(--color-cream)] leading-[1.12] ${
                  selectedRecipe ? 'text-2xl' : 'text-3xl sm:text-[2.4rem]'
                }`}
              >
                {selectedRecipe
                  ? 'Capture another kitchen story'
                  : "Save Dadi\u2019s spoken recipes without erasing the andaaz."}
              </h1>
              <p className="text-[14.5px] leading-relaxed text-[var(--color-cream-soft)]">
                Speak Hinglish naturally — phrases like{' '}
                <span className="font-heirloom italic text-[var(--color-saffron-bright)]">
                  thoda sa ghee
                </span>{' '}
                and{' '}
                <span className="font-heirloom italic text-[var(--color-saffron-bright)]">
                  ek mutthi kaaju
                </span>{' '}
                stay flagged with ranges and visual cues instead of fake numbers.
              </p>
            </div>

            {/* Action row: ONE primary saffron CTA + quiet secondary controls */}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy || recording}
                onClick={handleDemoExtract}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-[var(--color-saffron)] hover:bg-[var(--color-saffron-bright)] disabled:opacity-50 text-[#1a1106] font-semibold text-sm transition-colors cursor-pointer"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Try Gajar ka Halwa Demo
              </button>

              {!recording ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={startRecording}
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-[var(--color-hearth-line-strong)] bg-[var(--color-hearth-elevated)] hover:bg-[#2c2219] text-sm font-medium text-[var(--color-cream)] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Mic className="h-4 w-4 text-[var(--color-cream-soft)]" />
                  Record Mic (.webm)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-[var(--color-chili-line)] bg-[var(--color-chili-tint)] hover:bg-[#331818] text-sm font-medium text-[#ffb4b4] transition-colors cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-[var(--color-chili)] text-[var(--color-chili)] animate-pulse-dot" />
                  <span className="tabular-nums">Stop &amp; Transcribe ({formatTimer(recordSeconds)})</span>
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".webm,.mp3,.wav,.m4a,.ogg,.mp4,.flac,audio/*"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                disabled={busy || recording}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-[var(--color-hearth-line-strong)] bg-[var(--color-hearth-elevated)] hover:bg-[#2c2219] text-sm font-medium text-[var(--color-cream)] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Upload className="h-4 w-4 text-[var(--color-cream-soft)]" />
                Upload Audio
              </button>

              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-expanded={drawerOpen}
                className="inline-flex items-center gap-1.5 h-11 px-3 rounded-xl text-[13px] font-medium text-[var(--color-cream-soft)] hover:text-[var(--color-cream)] hover:bg-[var(--color-hearth-elevated)] transition-colors cursor-pointer"
              >
                <ScrollText className="h-4 w-4 text-[var(--color-cream-muted)]" />
                Paste / Dictate Hinglish
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    drawerOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {/* Hinglish transcript / dictation drawer — flat hairline separation, no nested card box */}
            {drawerOpen && (
              <form
                onSubmit={handleManualExtract}
                className="mt-5 pt-5 border-t border-[var(--color-hearth-line)] space-y-3 animate-reveal"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="dish-hint" className="sr-only">
                    Optional dish name
                  </label>
                  <input
                    id="dish-hint"
                    type="text"
                    value={dishHint}
                    onChange={(e) => setDishHint(e.target.value)}
                    placeholder="Optional dish name (e.g., Masala Chai, Dal Tadka)"
                    className="flex-1 min-w-[220px] h-10 sm:h-9 rounded-lg bg-[var(--color-hearth-bg)] border border-[var(--color-hearth-line-strong)] px-3 text-base sm:text-[13px] text-[var(--color-cream)] placeholder-[var(--color-cream-muted)] focus:outline-none focus:border-[var(--color-saffron)]"
                  />
                  <button
                    type="button"
                    onClick={toggleLiveDictation}
                    className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      dictating
                        ? 'border-[var(--color-chili-line)] bg-[var(--color-chili-tint)] text-[#ffb4b4]'
                        : 'border-[var(--color-hearth-line-strong)] bg-[var(--color-hearth-elevated)] text-[var(--color-cream-soft)] hover:text-[var(--color-cream)]'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {dictating ? 'Stop Dictation' : 'Browser Dictate'}
                  </button>
                </div>

                <label htmlFor="manual-transcript" className="sr-only">
                  Hinglish recipe commentary transcript
                </label>
                <textarea
                  ref={transcriptInputRef}
                  id="manual-transcript"
                  value={manualTranscript}
                  onChange={(e) => setManualTranscript(e.target.value)}
                  rows={3}
                  placeholder="Kadhai mein thoda sa ghee daalo, phir kaddookas ki gaajar jab tak naram ho ke khushboo na chhode bhuno…"
                  className="w-full rounded-lg bg-[var(--color-hearth-bg)] border border-[var(--color-hearth-line-strong)] px-3.5 py-2.5 text-base sm:text-[14px] leading-relaxed text-[var(--color-cream)] placeholder-[var(--color-cream-muted)] focus:outline-none focus:border-[var(--color-saffron)]"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[var(--color-cream-muted)]">
                    Bypasses S3 &amp; Transcribe; sends directly to Strands + Bedrock &amp; DynamoDB.
                  </span>
                  <button
                    type="submit"
                    disabled={busy || !manualTranscript.trim()}
                    className="h-9 px-4 rounded-lg bg-[var(--color-saffron)] hover:bg-[var(--color-saffron-bright)] disabled:opacity-45 text-[#1a1106] font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Extract with Strands + Bedrock
                  </button>
                </div>
              </form>
            )}

            {/* Honest 4-stage AWS Pipeline Stepper */}
            {showPipeline && <PipelineStepper steps={pipeline} />}

            {/* Honest, actionable error banner */}
            {errorBanner && (
              <div
                role="alert"
                className="mt-5 rounded-xl border border-[var(--color-chili-line)] bg-[var(--color-chili-tint)] px-4 py-3.5 text-[13px] space-y-2 animate-reveal"
              >
                <div className="flex flex-wrap items-center gap-2 font-semibold text-[#ffd1d1]">
                  <AlertCircle className="h-4 w-4 text-[var(--color-chili)] shrink-0" />
                  <span>{errorBanner.title}</span>
                  {errorBanner.code && (
                    <span className="font-mono text-[11px] font-normal px-1.5 py-0.5 rounded bg-black/30 text-[#ffb4b4]">
                      {errorBanner.code}
                    </span>
                  )}
                </div>
                {errorBanner.message && (
                  <p className="text-[#f0c7c7] break-words leading-relaxed">
                    {errorBanner.message}
                  </p>
                )}
                {errorBanner.hint && (
                  <p className="text-[var(--color-cream-soft)] leading-relaxed">
                    {errorBanner.hint}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  {errorBanner.s3Key && (
                    <span className="font-mono text-[11px] text-[#8ee3be]">
                      Preserved in S3: {errorBanner.s3Key}
                    </span>
                  )}
                  {errorBanner.canOpenDrawer && (
                    <button
                      type="button"
                      onClick={openTranscriptDrawer}
                      className="text-xs font-semibold text-[var(--color-saffron-bright)] hover:underline cursor-pointer"
                    >
                      Open Hinglish transcript drawer &rarr;
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Subtle supported formats line when idle */}
            {!showPipeline && !errorBanner && !drawerOpen && (
              <p className="mt-5 pt-4 border-t border-[var(--color-hearth-line)] text-xs text-[var(--color-cream-muted)]">
                Audio formats: <span className="font-mono">webm, mp3, wav, m4a, ogg, mp4, flac</span> (up to 25&nbsp;MB)
                {recipes.length > 0 && (
                  <>
                    {' '}&middot;{' '}
                    <span className="tabular-nums">
                      {recipeCounts(selectedRecipe).confirmedVague} of{' '}
                      {recipeCounts(selectedRecipe).totalVague} andaaz confirmed
                    </span>{' '}
                    on active recipe
                  </>
                )}
              </p>
            )}
          </section>

          {/* Active Recipe Heirloom View */}
          {selectedRecipe && (
            <RecipeView
              recipe={selectedRecipe}
              fallbackModel={health?.modelId || health?.model}
              fallbackProvider={health?.modelProvider}
              draftQuantities={draftQuantities}
              confirmingId={confirmingId}
              onChangeDraft={(id, val) =>
                setDraftQuantities((prev) => ({ ...prev, [id]: val }))
              }
              onConfirm={handleConfirmQuantity}
            />
          )}
        </main>
      </div>
    </div>
  );
}
