import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  Database,
  Eye,
  FileAudio,
  Flame,
  HardDrive,
  Loader2,
  Mic,
  RefreshCw,
  ScrollText,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';

const INITIAL_STEPS = [
  { id: 's3', label: 'Uploading to S3', detail: 'Audio heirloom storage' },
  { id: 'transcribe', label: 'Transcribing (Amazon Transcribe)', detail: 'Hinglish hi-IN / en-IN' },
  { id: 'bedrock', label: 'Structuring (Strands + Bedrock)', detail: 'Flagging vague phrases' },
  { id: 'ddb', label: 'Saved to DynamoDB', detail: 'AndaazSeRecipes' },
];

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatTimer(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function recipeCounts(recipe) {
  const ings = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
  const vague = ings.filter((i) => i.isVague);
  const confirmed = vague.filter((i) => i.confirmed);
  return { totalVague: vague.length, confirmedVague: confirmed.length };
}

function StepIcon({ status }) {
  if (status === 'done') return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />;
  if (status === 'active') return <Loader2 className="h-4 w-4 text-amber-400 animate-spin shrink-0" />;
  if (status === 'error') return <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />;
  if (status === 'skipped') return <span className="h-2.5 w-2.5 rounded-full bg-[#4a3a2d] shrink-0" />;
  return <span className="h-2.5 w-2.5 rounded-full border border-[#5a4534] shrink-0" />;
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [recipes, setRecipes] = useState([]);
  const [selectedRecipe, setSelectedRecipe] = useState(null);
  const [loadingRecipes, setLoadingRecipes] = useState(false);

  const [pipeline, setPipeline] = useState(
    INITIAL_STEPS.map((s) => ({ ...s, status: 'idle', note: '' })),
  );
  const [showPipeline, setShowPipeline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);

  const [draftQuantities, setDraftQuantities] = useState({});
  const [confirmingId, setConfirmingId] = useState(null);

  // Mic recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const fileInputRef = useRef(null);

  // Direct Hinglish transcript input
  const [manualTranscript, setManualTranscript] = useState('');
  const [dishHint, setDishHint] = useState('');
  const [dictating, setDictating] = useState(false);
  const recognitionRef = useRef(null);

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
      const res = await fetch('/api/health');
      const data = await res.json();
      setHealth(data);
    } catch (err) {
      setHealth({ status: 'offline', error: err.message });
    }
  }, []);

  const fetchRecipes = useCallback(
    async (keepSelection = true) => {
      setLoadingRecipes(true);
      try {
        const res = await fetch('/api/recipes');
        const data = await res.json();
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
        setErrorBanner({ title: 'Could not load saved recipes', message: err.message });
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
    updateStep('s3', 'active', `Uploading ${filename}...`);
    try {
      const form = new FormData();
      form.append('file', fileBlob, filename);

      // Single backend call handles S3 upload + Transcribe job polling
      const uploadRes = await fetch('/api/upload', { method: 'POST', body: form });
      const uploadData = await uploadRes.json();

      if (!uploadRes.ok) {
        if (uploadData.s3Key) {
          updateStep('s3', 'done', uploadData.s3Key);
          updateStep('transcribe', 'error', uploadData.code || 'Blocked');
        } else {
          updateStep('s3', 'error', uploadData.error || 'Upload failed');
        }
        setErrorBanner({
          title: uploadData.code === 'TRANSCRIBE_ACCESS_DENIED'
            ? 'Audio uploaded to S3; Amazon Transcribe blocked by plan SCP'
            : 'Audio upload / transcription failed',
          code: uploadData.code,
          message: uploadData.error,
          hint: uploadData.hint,
          s3Key: uploadData.s3Key,
        });
        return;
      }

      updateStep('s3', 'done', uploadData.s3Key);
      updateStep('transcribe', 'done', uploadData.jobName);
      updateStep('bedrock', 'active', 'Extracting Hinglish recipe & visual cues...');

      const extractRes = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: uploadData.transcript,
          s3Key: uploadData.s3Key,
          transcribeJob: uploadData.jobName,
          dishHint: dishHint.trim() || undefined,
        }),
      });
      const recipe = await extractRes.json();
      if (!extractRes.ok) {
        updateStep('bedrock', 'error', recipe.code || 'Extraction failed');
        setErrorBanner({
          title: 'Bedrock extraction failed',
          code: recipe.code,
          message: recipe.error,
          hint: recipe.hint,
        });
        return;
      }

      updateStep('bedrock', 'done', recipe.bedrockModel || health?.model || 'Nova Lite');
      updateStep('ddb', 'done', recipe.recipeId);
      selectRecipe(recipe);
      setRecipes((prev) => [recipe, ...prev.filter((r) => r.recipeId !== recipe.recipeId)]);
    } catch (err) {
      updateStep('s3', 'error', err.message);
      setErrorBanner({ title: 'Pipeline error', message: err.message });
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
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorBanner({
        title: 'Microphone unavailable',
        message: 'Your browser does not support MediaRecorder here. Upload an audio file or try the demo.',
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
      setErrorBanner({ title: 'Microphone access denied', message: err.message });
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
    updateStep('s3', 'skipped', 'Built-in Hinglish commentary');
    updateStep('transcribe', 'skipped', 'Demo transcript');
    updateStep('bedrock', 'active', 'Running Strands Agent on Amazon Bedrock...');
    try {
      const res = await fetch('/api/demo-extract', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        updateStep('bedrock', 'error', data.code || 'Bedrock error');
        setErrorBanner({
          title: 'Bedrock extraction unavailable',
          code: data.code,
          message: data.error,
          hint: data.hint,
        });
        return;
      }
      updateStep('bedrock', 'done', data.bedrockModel || health?.model || 'Nova Lite');
      updateStep('ddb', 'done', data.recipeId);
      selectRecipe(data);
      setRecipes((prev) => [data, ...prev.filter((r) => r.recipeId !== data.recipeId)]);
    } catch (err) {
      updateStep('bedrock', 'error', err.message);
      setErrorBanner({ title: 'Demo extraction error', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleManualExtract = async (e) => {
    e.preventDefault();
    if (!manualTranscript.trim()) return;
    setBusy(true);
    resetPipeline();
    updateStep('s3', 'skipped', 'Text transcript input');
    updateStep('transcribe', 'skipped', 'Text transcript input');
    updateStep('bedrock', 'active', 'Running Strands Agent on Amazon Bedrock...');
    try {
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: manualTranscript.trim(),
          dishHint: dishHint.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        updateStep('bedrock', 'error', data.code || 'Bedrock error');
        setErrorBanner({
          title: 'Bedrock extraction failed',
          code: data.code,
          message: data.error,
          hint: data.hint,
        });
        return;
      }
      updateStep('bedrock', 'done', data.bedrockModel || health?.model || 'Nova Lite');
      updateStep('ddb', 'done', data.recipeId);
      selectRecipe(data);
      setRecipes((prev) => [data, ...prev.filter((r) => r.recipeId !== data.recipeId)]);
    } catch (err) {
      updateStep('bedrock', 'error', err.message);
      setErrorBanner({ title: 'Extraction error', message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const toggleLiveDictation = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorBanner({
        title: 'Browser dictation unavailable',
        message: 'Use Chrome/Edge for live Hinglish dictation, or paste the transcript directly.',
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
      const res = await fetch(`/api/recipes/${selectedRecipe.recipeId}/confirm`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredientId: ing.id, quantity }),
      });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || 'Failed to confirm quantity');
      selectRecipe(updated);
      setRecipes((prev) =>
        prev.map((r) => (r.recipeId === updated.recipeId ? updated : r)),
      );
    } catch (err) {
      setErrorBanner({ title: 'Could not save confirmation', message: err.message });
    } finally {
      setConfirmingId(null);
    }
  };

  const vagueIngredients = (selectedRecipe?.ingredients || []).filter((i) => i.isVague);
  const exactIngredients = (selectedRecipe?.ingredients || []).filter((i) => !i.isVague);
  const activeCounts = recipeCounts(selectedRecipe);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="border-b border-[#2e231a] bg-[#140f0c]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <Flame className="h-5 w-5 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-heirloom text-xl font-semibold tracking-wide text-[#faf3eb]">
                  Andaaz Se
                </h1>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300 font-medium">
                  Winter Hacks
                </span>
              </div>
              <p className="text-xs text-[#b8a594]">
                Preserving Dadi&apos;s spoken Hinglish intuition without erasing the soul of the dish
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
                health?.status === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : health?.status === 'offline'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.status === 'ok'
                    ? 'bg-emerald-400'
                    : health?.status === 'offline'
                    ? 'bg-rose-400'
                    : 'bg-amber-400'
                }`}
              />
              {health?.status === 'ok'
                ? `AWS Live · ${health.region}`
                : health?.status === 'offline'
                ? 'Backend Offline'
                : 'Connecting AWS...'}
            </span>
            {health?.model && (
              <span className="hidden md:inline-flex items-center px-2.5 py-1 rounded-full bg-[#1e1712] border border-[#35281e] text-[#c7b3a1] font-mono text-[11px]">
                {health.model}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main layout */}
      <div className="max-w-7xl w-full mx-auto flex-1 flex flex-col lg:flex-row gap-6 px-4 sm:px-6 py-6">
        {/* Sidebar: Saved Recipes from DynamoDB */}
        <aside className="lg:w-72 shrink-0 flex flex-col gap-3">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-amber-400" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#cbb7a5]">
                Saved Recipes
              </h2>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#241b15] text-[#bfa996]">
                {recipes.length}
              </span>
            </div>
            <button
              onClick={() => fetchRecipes(true)}
              className="p-1.5 rounded-lg text-[#bfa996] hover:text-amber-300 hover:bg-[#241b15] transition"
              title="Refresh from DynamoDB"
              type="button"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingRecipes ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
            {recipes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#3b2d22] bg-[#18120e] p-4 text-xs text-[#9f8d7d] leading-relaxed">
                No recipes in DynamoDB yet. Record your kitchen commentary, upload audio, or click{' '}
                <span className="text-amber-300 font-medium">Try Gajar ka Halwa Demo</span>.
              </div>
            ) : (
              recipes.map((recipe) => {
                const { totalVague, confirmedVague } = recipeCounts(recipe);
                const isSelected = selectedRecipe?.recipeId === recipe.recipeId;
                const allDone = totalVague > 0 && confirmedVague === totalVague;
                return (
                  <button
                    key={recipe.recipeId}
                    type="button"
                    onClick={() => selectRecipe(recipe)}
                    className={`w-full text-left rounded-xl p-3.5 border transition ${
                      isSelected
                        ? 'bg-[#261c13] border-amber-500/50 shadow-sm shadow-amber-950/40'
                        : 'bg-[#18120e] border-[#2d2219] hover:border-[#4b3828] hover:bg-[#1f1711]'
                    }`}
                  >
                    <p className="font-heirloom text-sm font-semibold text-[#f7efe6] truncate">
                      {recipe.title}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-[#a99684]">
                      <span className="truncate">{recipe.dish}</span>
                      <span>{formatDate(recipe.createdAt)}</span>
                    </div>
                    {totalVague > 0 && (
                      <div className="mt-2">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                            allDone
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                          }`}
                        >
                          {allDone ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          {confirmedVague}/{totalVague} confirmed
                        </span>
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 space-y-6">
          {/* Capture Studio Card */}
          <section className="rounded-2xl border border-[#34271d] bg-[#1a140f] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-heirloom text-lg font-semibold text-[#faf3eb]">
                  Capture Kitchen Commentary
                </h2>
                <p className="text-xs text-[#a99684] mt-0.5">
                  Speak Hinglish naturally — &ldquo;thoda sa ghee&rdquo;, &ldquo;ek mutthi kaaju&rdquo;, &ldquo;andaaz se cheeni&rdquo;
                </p>
              </div>
              <button
                type="button"
                disabled={busy || recording}
                onClick={handleDemoExtract}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#1a120a] font-semibold text-sm transition shadow-lg shadow-amber-950/30 cursor-pointer"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Try Gajar ka Halwa Demo
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {!recording ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={startRecording}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#493728] bg-[#241b14] hover:border-amber-500/50 hover:text-amber-200 text-sm text-[#efe4d8] disabled:opacity-50 transition cursor-pointer"
                >
                  <Mic className="h-4 w-4 text-amber-400" />
                  Record Mic (.webm)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-500/50 bg-rose-500/15 hover:bg-rose-500/25 text-sm text-rose-200 transition cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-rose-400 text-rose-400" />
                  Stop &amp; Transcribe ({formatTimer(recordSeconds)})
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
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#493728] bg-[#241b14] hover:border-amber-500/50 hover:text-amber-200 text-sm text-[#efe4d8] disabled:opacity-50 transition cursor-pointer"
              >
                <Upload className="h-4 w-4 text-amber-400" />
                Upload Audio
              </button>

              <span className="text-[11px] text-[#8f7d6e]">
                Supports webm, mp3, wav, m4a, ogg, mp4, flac
              </span>
            </div>

            {/* Optional direct transcript / browser dictation drawer */}
            <details className="rounded-xl border border-[#2d2219] bg-[#15100c] px-4 py-2.5 group">
              <summary className="cursor-pointer text-xs font-medium text-[#c8b3a0] hover:text-amber-300 select-none flex items-center gap-2">
                <ScrollText className="h-3.5 w-3.5 text-amber-400" />
                Or paste / dictate a Hinglish transcript directly (bypasses audio upload)
              </summary>
              <form onSubmit={handleManualExtract} className="mt-3 space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={dishHint}
                    onChange={(e) => setDishHint(e.target.value)}
                    placeholder="Optional dish name (e.g., Gajar ka Halwa)"
                    className="flex-1 min-w-[200px] rounded-lg bg-[#1d1610] border border-[#3a2c21] px-3 py-1.5 text-xs text-[#f5ede4] placeholder-[#7d6c5d] focus:outline-none focus:border-amber-500/60"
                  />
                  <button
                    type="button"
                    onClick={toggleLiveDictation}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition cursor-pointer ${
                      dictating
                        ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                        : 'border-[#3a2c21] bg-[#1d1610] text-[#d6c2b0] hover:border-amber-500/50'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {dictating ? 'Stop Dictation' : 'Browser Dictate'}
                  </button>
                </div>
                <textarea
                  value={manualTranscript}
                  onChange={(e) => setManualTranscript(e.target.value)}
                  rows={3}
                  placeholder="Kadhai mein thoda sa ghee daalo, phir gajar ko jab tak naram na ho bhuno..."
                  className="w-full rounded-lg bg-[#1d1610] border border-[#3a2c21] px-3 py-2 text-xs text-[#f5ede4] placeholder-[#7d6c5d] focus:outline-none focus:border-amber-500/60"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy || !manualTranscript.trim()}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-500/90 hover:bg-amber-400 disabled:opacity-40 text-[#1a120a] font-semibold text-xs transition cursor-pointer"
                  >
                    Extract with Strands + Bedrock
                  </button>
                </div>
              </form>
            </details>

            {/* Live AWS Pipeline Stepper */}
            {showPipeline && (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 pt-1">
                {pipeline.map((step) => (
                  <div
                    key={step.id}
                    className={`rounded-xl border px-3 py-2.5 flex items-start gap-2.5 ${
                      step.status === 'done'
                        ? 'bg-emerald-500/8 border-emerald-500/30'
                        : step.status === 'active'
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : step.status === 'error'
                        ? 'bg-rose-500/10 border-rose-500/40'
                        : 'bg-[#15100c] border-[#2a2018]'
                    }`}
                  >
                    <div className="mt-0.5">
                      <StepIcon status={step.status} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#f2e8dd] truncate">{step.label}</p>
                      <p className="text-[11px] text-[#9e8c7c] truncate mt-0.5">
                        {step.note || step.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Error Banner */}
            {errorBanner && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3.5 text-xs space-y-1">
                <div className="flex items-center gap-2 font-semibold text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errorBanner.title}</span>
                  {errorBanner.code && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-200">
                      {errorBanner.code}
                    </span>
                  )}
                </div>
                {errorBanner.message && (
                  <p className="text-rose-100/85 break-words">{errorBanner.message}</p>
                )}
                {errorBanner.hint && (
                  <p className="text-amber-200/90 pt-0.5">{errorBanner.hint}</p>
                )}
                {errorBanner.s3Key && (
                  <p className="font-mono text-[11px] text-emerald-300">
                    Uploaded S3 Key: {errorBanner.s3Key}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Recipe Heirloom View */}
          {!selectedRecipe ? (
            <section className="rounded-2xl border border-dashed border-[#34271d] bg-[#16110d] p-12 text-center space-y-3">
              <ChefHat className="h-10 w-10 text-amber-400/70 mx-auto" />
              <h3 className="font-heirloom text-xl text-[#f5ede4]">
                Every heirloom recipe starts with a voice
              </h3>
              <p className="text-sm text-[#9f8d7d] max-w-md mx-auto">
                Click <span className="text-amber-300 font-medium">Try Gajar ka Halwa Demo</span>{' '}
                or record Dadi&apos;s instructions to see vague Hinglish phrases flagged with ranges and visual cues.
              </p>
            </section>
          ) : (
            <article className="space-y-6">
              {/* Recipe Header + AWS Metadata Chips */}
              <section className="rounded-2xl border border-[#34271d] bg-[#1a140f] p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300 font-medium">
                        {selectedRecipe.dish}
                      </span>
                      {selectedRecipe.servings && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#261c14] border border-[#3b2d22] text-[#c7b3a1]">
                          Serves {selectedRecipe.servings}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[#9e8c7c]">
                        <Clock className="h-3.5 w-3.5" />
                        {formatDate(selectedRecipe.createdAt)}
                      </span>
                    </div>
                    <h2 className="font-heirloom text-3xl font-bold text-[#faf3eb]">
                      {selectedRecipe.title}
                    </h2>
                  </div>

                  {/* Vague confirmation progress */}
                  <div className="rounded-xl border border-[#3b2d22] bg-[#140f0b] px-4 py-2.5 text-right">
                    <p className="text-[11px] uppercase tracking-wider text-[#9e8c7c]">
                      Andaaz Se Locked In
                    </p>
                    <p className="text-lg font-semibold text-amber-300">
                      {activeCounts.confirmedVague} / {activeCounts.totalVague}
                      <span className="text-xs font-normal text-[#b8a594] ml-1.5">confirmed</span>
                    </p>
                  </div>
                </div>

                {/* AWS Metadata Chips for Demo Video */}
                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#2d2219]">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#140f0b] border border-[#2f231a] text-[11px] font-mono text-[#cbb7a5]">
                    <Database className="h-3 w-3 text-emerald-400" />
                    DDB: {selectedRecipe.recipeId}
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#140f0b] border border-[#2f231a] text-[11px] font-mono text-[#cbb7a5]">
                    <Sparkles className="h-3 w-3 text-amber-400" />
                    Model: {selectedRecipe.bedrockModel || health?.model || 'apac.amazon.nova-lite-v1:0'}
                  </span>
                  {selectedRecipe.s3Key && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#140f0b] border border-[#2f231a] text-[11px] font-mono text-[#cbb7a5]">
                      <HardDrive className="h-3 w-3 text-sky-400" />
                      S3: {selectedRecipe.s3Key}
                    </span>
                  )}
                  {selectedRecipe.transcribeJob && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#140f0b] border border-[#2f231a] text-[11px] font-mono text-[#cbb7a5]">
                      <FileAudio className="h-3 w-3 text-violet-400" />
                      Transcribe: {selectedRecipe.transcribeJob}
                    </span>
                  )}
                </div>
              </section>

              {/* Ingredients: Andaaz Se Flagged Cards */}
              <section className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <Sparkles className="h-4 w-4 text-amber-400" />
                  <h3 className="font-heirloom text-xl font-semibold text-[#faf3eb]">
                    Ingredients &amp; Andaaz Se Checks
                  </h3>
                </div>

                {vagueIngredients.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {vagueIngredients.map((ing) => {
                      const confirmed = Boolean(ing.confirmed);
                      return (
                        <div
                          key={ing.id}
                          className={`rounded-2xl border p-4 space-y-3 transition ${
                            confirmed
                              ? 'bg-[#0f1f18] border-emerald-500/40'
                              : 'bg-[#23190f] border-amber-500/40'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="font-semibold text-[#faf3eb]">{ing.name}</h4>
                              <p className="text-xs italic text-amber-200/90 mt-0.5">
                                &ldquo;{ing.originalPhrase}&rdquo;
                              </p>
                            </div>
                            <span
                              className={`shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full border ${
                                confirmed
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                              }`}
                            >
                              {confirmed ? (
                                <>
                                  <CheckCircle2 className="h-3 w-3" /> Confirmed
                                </>
                              ) : (
                                'Andaaz Se'
                              )}
                            </span>
                          </div>

                          <div className="space-y-1.5 text-xs">
                            <p className="text-[#d7c5b4]">
                              <span className="text-[#9e8c7c]">Suggested range: </span>
                              <span className="font-medium text-[#faf3eb]">{ing.suggestedRange}</span>
                            </p>
                            <p className="text-[#d7c5b4] flex items-start gap-1.5">
                              <Eye className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <span>{ing.visualCue}</span>
                            </p>
                          </div>

                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={draftQuantities[ing.id] ?? ''}
                              onChange={(e) =>
                                setDraftQuantities((prev) => ({
                                  ...prev,
                                  [ing.id]: e.target.value,
                                }))
                              }
                              placeholder={ing.suggestedRange || 'Exact quantity'}
                              className="flex-1 min-w-0 rounded-lg bg-[#140f0b] border border-[#3e3024] px-3 py-1.5 text-xs text-[#faf3eb] focus:outline-none focus:border-amber-500/60"
                            />
                            <button
                              type="button"
                              disabled={confirmingId === ing.id}
                              onClick={() => handleConfirmQuantity(ing)}
                              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                                confirmed
                                  ? 'bg-emerald-600/80 hover:bg-emerald-500 text-white'
                                  : 'bg-amber-500 hover:bg-amber-400 text-[#1a120a]'
                              }`}
                            >
                              {confirmingId === ing.id ? 'Saving...' : confirmed ? 'Update' : 'Confirm Quantity'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {exactIngredients.length > 0 && (
                  <div className="rounded-2xl border border-[#2f231a] bg-[#17120d] divide-y divide-[#261c14]">
                    {exactIngredients.map((ing) => (
                      <div
                        key={ing.id}
                        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                      >
                        <span className="text-[#efe4d8]">{ing.name}</span>
                        <span className="text-xs font-medium text-[#cbb7a5]">
                          {ing.quantity || ing.originalPhrase}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Step-by-step Instructions with Prominent Visual Cues */}
              <section className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <ChefHat className="h-4 w-4 text-amber-400" />
                  <h3 className="font-heirloom text-xl font-semibold text-[#faf3eb]">
                    Method &amp; Sensory Cues
                  </h3>
                </div>

                <ol className="space-y-3">
                  {(selectedRecipe.steps || []).map((step) => (
                    <li
                      key={step.stepNumber}
                      className="rounded-2xl border border-[#34271d] bg-[#1a140f] p-4 flex gap-4"
                    >
                      <span className="h-8 w-8 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 font-heirloom font-bold text-sm flex items-center justify-center shrink-0">
                        {step.stepNumber}
                      </span>
                      <div className="flex-1 min-w-0 space-y-2.5">
                        <p className="text-sm text-[#f5ede4] leading-relaxed">{step.instruction}</p>
                        {step.visualCue && (
                          <div className="rounded-xl border-l-2 border-amber-400 bg-amber-500/8 px-3.5 py-2 flex items-start gap-2">
                            <Eye className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                            <div className="text-xs leading-relaxed">
                              <span className="font-semibold text-amber-300">Visual Cue: </span>
                              <span className="text-[#e6d5c3]">{step.visualCue}</span>
                            </div>
                          </div>
                        )}
                        {step.vagueRef && (
                          <span className="inline-block text-[11px] px-2 py-0.5 rounded bg-[#261c14] border border-[#3d2e22] text-amber-200/90 italic">
                            From: &ldquo;{step.vagueRef}&rdquo;
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              {/* Collapsible Raw Hinglish Transcript */}
              <details className="rounded-2xl border border-[#2f231a] bg-[#16110d] px-5 py-3.5">
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-[#b8a594] hover:text-amber-300 select-none flex items-center gap-2">
                  <ScrollText className="h-4 w-4 text-amber-400" />
                  Raw Hinglish Source Transcript
                </summary>
                <p className="mt-3 text-sm text-[#d8c7b6] leading-relaxed whitespace-pre-wrap border-t border-[#261c14] pt-3">
                  {selectedRecipe.sourceTranscript}
                </p>
              </details>
            </article>
          )}
        </main>
      </div>
    </div>
  );
}
