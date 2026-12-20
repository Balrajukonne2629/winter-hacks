import React, { useEffect } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  Database,
  Eye,
  FileAudio,
  HardDrive,
  ScrollText,
  Sparkles,
} from 'lucide-react';
import { recipeCounts } from './Sidebar.jsx';

function formatFullDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function RecipeView({
  recipe,
  fallbackModel,
  fallbackProvider,
  draftQuantities,
  confirmingId,
  onChangeDraft,
  onConfirm,
}) {
  const vagueIngredients = (recipe.ingredients || []).filter((i) => i.isVague);
  const exactIngredients = (recipe.ingredients || []).filter((i) => !i.isVague);
  const { totalVague, confirmedVague } = recipeCounts(recipe);
  const pct = totalVague > 0 ? Math.round((confirmedVague / totalVague) * 100) : 0;
  const allConfirmed = totalVague > 0 && confirmedVague === totalVague;
  const modelLabel = recipe.modelId || recipe.bedrockModel || fallbackModel;
  const providerLabel = recipe.modelProvider || fallbackProvider || 'bedrock';

  // Dynamic Recipe JSON-LD strictly from real visible fields; cleaned up on switch/unmount
  useEffect(() => {
    const scriptId = 'andaaz-se-recipe-jsonld';
    const existing = document.getElementById(scriptId);
    if (existing) existing.remove();

    const ingredients = (recipe.ingredients || [])
      .map((i) => {
        const qty = i.quantity || i.suggestedRange || i.originalPhrase || '';
        return [qty, i.name].filter(Boolean).join(' ').trim();
      })
      .filter(Boolean);

    const instructions = (recipe.steps || [])
      .filter((s) => s && s.instruction)
      .map((s) => ({
        '@type': 'HowToStep',
        position: s.stepNumber,
        text: s.visualCue ? `${s.instruction} Visual cue: ${s.visualCue}` : s.instruction,
      }));

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: recipe.title,
      description: `${recipe.dish} heirloom recipe preserving spoken Hinglish cues (${confirmedVague} of ${totalVague} vague quantities confirmed).`,
      recipeCategory: recipe.dish,
      ...(recipe.servings ? { recipeYield: `${recipe.servings} servings` } : {}),
      ...(recipe.createdAt ? { datePublished: recipe.createdAt } : {}),
      ...(ingredients.length > 0 ? { recipeIngredient: ingredients } : {}),
      ...(instructions.length > 0 ? { recipeInstructions: instructions } : {}),
    };

    const script = document.createElement('script');
    script.id = scriptId;
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);

    return () => {
      script.remove();
    };
  }, [recipe, confirmedVague, totalVague]);

  return (
    <article
      key={recipe.recipeId}
      className="animate-reveal space-y-10 pb-12"
    >
      {/* Editorial Recipe Header */}
      <header className="pb-6 border-b border-[var(--color-hearth-line)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <h2 className="font-heirloom text-3xl sm:text-4xl font-bold tracking-[-0.02em] text-[var(--color-cream)] leading-[1.15]">
              {recipe.title}
            </h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--color-cream-muted)]">
              <span className="text-[var(--color-cream-soft)] font-medium">{recipe.dish}</span>
              {recipe.servings && (
                <span className="tabular-nums">Serves {recipe.servings}</span>
              )}
              {recipe.createdAt && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Clock className="h-3.5 w-3.5" />
                  {formatFullDate(recipe.createdAt)}
                </span>
              )}
            </div>
          </div>

          {totalVague > 0 && (
            <div className="sm:text-right shrink-0 space-y-1.5 min-w-[180px]">
              <p
                className={`text-[13px] font-medium tabular-nums ${
                  allConfirmed
                    ? 'text-[var(--color-cardamom)]'
                    : 'text-[var(--color-saffron-bright)]'
                }`}
              >
                {confirmedVague} of {totalVague} andaaz confirmed
              </p>
              <div
                className="h-1.5 w-full rounded-full bg-[var(--color-hearth-elevated)] overflow-hidden"
                role="progressbar"
                aria-valuenow={confirmedVague}
                aria-valuemin={0}
                aria-valuemax={totalVague}
                aria-label="Confirmed vague measurements"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ease-out ${
                    allConfirmed
                      ? 'bg-[var(--color-cardamom)]'
                      : 'bg-[var(--color-saffron)]'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Flagged "Andaaz Se" Ingredients */}
      <section className="space-y-5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-heirloom text-2xl font-semibold text-[var(--color-cream)]">
            Ingredients
          </h3>
          {vagueIngredients.length > 0 && (
            <p className="text-xs text-[var(--color-cream-muted)]">
              Edit &amp; confirm Dadi&apos;s intuition to save to DynamoDB
            </p>
          )}
        </div>

        {vagueIngredients.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {vagueIngredients.map((ing) => {
              const confirmed = Boolean(ing.confirmed);
              const isSaving = confirmingId === ing.id;
              return (
                <div
                  key={ing.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-4 transition-colors duration-300 ${
                    confirmed
                      ? 'bg-[var(--color-cardamom-tint)] border-[var(--color-cardamom-line)]'
                      : 'bg-[var(--color-saffron-tint)] border-[var(--color-saffron-line)]'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-[15px] font-semibold text-[var(--color-cream)] leading-snug">
                          {ing.name}
                        </h4>
                        {ing.originalPhrase && (
                          <p
                            className={`font-heirloom italic text-[15px] mt-0.5 leading-snug ${
                              confirmed
                                ? 'text-[#9fe3c5]'
                                : 'text-[var(--color-saffron-bright)]'
                            }`}
                          >
                            &ldquo;{ing.originalPhrase}&rdquo;
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                          confirmed
                            ? 'bg-[#133325] border-[var(--color-cardamom-line)] text-[#8ee3be]'
                            : 'bg-[#33220f] border-[var(--color-saffron-line)] text-[var(--color-saffron-bright)]'
                        }`}
                      >
                        {confirmed ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Confirmed
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3 w-3" />
                            Andaaz Se
                          </>
                        )}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-[13px] leading-relaxed">
                      {ing.suggestedRange && (
                        <p className="text-[var(--color-cream-soft)]">
                          <span className="text-[var(--color-cream-muted)]">Suggested range: </span>
                          <span className="font-mono text-xs text-[var(--color-cream)]">
                            {ing.suggestedRange}
                          </span>
                        </p>
                      )}
                      {ing.visualCue && (
                        <p className="text-[var(--color-cream-soft)] flex items-start gap-2">
                          <Eye
                            className={`h-4 w-4 shrink-0 mt-0.5 ${
                              confirmed
                                ? 'text-[var(--color-cardamom)]'
                                : 'text-[var(--color-saffron)]'
                            }`}
                          />
                          <span>{ing.visualCue}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onConfirm(ing);
                    }}
                    className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-3 border-t border-white/10"
                  >
                    <label htmlFor={`qty-${ing.id}`} className="sr-only">
                      Confirmed quantity for {ing.name}
                    </label>
                    <input
                      id={`qty-${ing.id}`}
                      type="text"
                      value={draftQuantities[ing.id] ?? ''}
                      onChange={(e) => onChangeDraft(ing.id, e.target.value)}
                      placeholder={ing.suggestedRange || 'Exact quantity'}
                      className="flex-1 min-w-0 h-10 sm:h-9 rounded-lg bg-[var(--color-hearth-bg)] border border-[var(--color-hearth-line-strong)] px-3 text-base sm:text-[13px] font-mono text-[var(--color-cream)] placeholder-[var(--color-cream-muted)] focus:outline-none focus:border-[var(--color-saffron)]"
                    />
                    <button
                      type="submit"
                      disabled={isSaving || !(draftQuantities[ing.id] || '').trim()}
                      className={`shrink-0 h-9 px-3.5 rounded-lg text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-45 ${
                        confirmed
                          ? 'bg-[var(--color-cardamom)] hover:bg-[#49d499] text-[#071911]'
                          : 'bg-[var(--color-saffron)] hover:bg-[var(--color-saffron-bright)] text-[#1a1106]'
                      }`}
                    >
                      {isSaving ? 'Saving…' : confirmed ? 'Update' : 'Confirm Quantity'}
                    </button>
                  </form>
                </div>
              );
            })}
          </div>
        )}

        {/* Exact measured ingredients — calm hairline list, no card clutter */}
        {exactIngredients.length > 0 && (
          <div className="pt-2">
            {vagueIngredients.length > 0 && (
              <p className="text-xs font-medium text-[var(--color-cream-muted)] mb-2">
                Measured ingredients
              </p>
            )}
            <ul className="divide-y divide-[var(--color-hearth-line)] border-t border-b border-[var(--color-hearth-line)]">
              {exactIngredients.map((ing) => (
                <li
                  key={ing.id}
                  className="py-3 flex flex-wrap items-baseline justify-between gap-2 text-[15px]"
                >
                  <span className="text-[var(--color-cream)]">{ing.name}</span>
                  <span className="font-mono text-[13px] tabular-nums text-[var(--color-cream-soft)]">
                    {ing.quantity || ing.originalPhrase}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Editorial Method Steps */}
      {(recipe.steps || []).length > 0 && (
        <section className="space-y-5 pt-2">
          <h3 className="font-heirloom text-2xl font-semibold text-[var(--color-cream)]">
            Method &amp; Visual Cues
          </h3>

          <ol className="divide-y divide-[var(--color-hearth-line)] border-t border-b border-[var(--color-hearth-line)]">
            {recipe.steps.map((step) => (
              <li
                key={step.stepNumber}
                className="py-6 flex gap-4 sm:gap-6 items-start"
              >
                <span className="font-heirloom text-2xl font-semibold tabular-nums text-[var(--color-saffron)] w-8 shrink-0 leading-none pt-0.5">
                  {step.stepNumber}
                </span>
                <div className="flex-1 min-w-0 space-y-3 max-w-[68ch]">
                  <p className="text-[15.5px] leading-[1.68] text-[var(--color-cream)]">
                    {step.instruction}
                  </p>
                  {step.visualCue && (
                    <div className="rounded-lg bg-[var(--color-saffron-tint)] border border-[var(--color-saffron-line)]/65 px-3.5 py-2.5 flex items-start gap-2.5">
                      <Eye className="h-4 w-4 text-[var(--color-saffron)] shrink-0 mt-0.5" />
                      <p className="text-[13px] leading-relaxed text-[var(--color-cream-soft)]">
                        <span className="font-semibold text-[var(--color-saffron-bright)]">
                          Visual Cue:{' '}
                        </span>
                        {step.visualCue}
                      </p>
                    </div>
                  )}
                  {step.vagueRef && (
                    <p className="font-heirloom italic text-[13px] text-[var(--color-cream-muted)]">
                      From Dadi&apos;s phrase: &ldquo;{step.vagueRef}&rdquo;
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Demo-video Proof Strip: Collapsible Transcript + Compact AWS Metadata */}
      <footer className="space-y-4 pt-2">
        {recipe.sourceTranscript && (
          <details className="group border border-[var(--color-hearth-line)] rounded-xl bg-[var(--color-hearth-surface)]">
            <summary className="px-4 py-3 cursor-pointer select-none flex items-center justify-between gap-2 text-[13px] font-medium text-[var(--color-cream-soft)] hover:text-[var(--color-cream)]">
              <span className="inline-flex items-center gap-2">
                <ScrollText className="h-4 w-4 text-[var(--color-cream-muted)]" />
                Raw Hinglish Source Transcript
              </span>
              <ChevronDown className="h-4 w-4 text-[var(--color-cream-muted)] transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <div className="px-4 pb-4 pt-3 border-t border-[var(--color-hearth-line)]">
              <p className="text-[14px] leading-[1.7] text-[var(--color-cream-soft)] whitespace-pre-wrap max-w-[70ch]">
                {recipe.sourceTranscript}
              </p>
            </div>
          </details>
        )}

        <div
          aria-label="AWS artifact metadata"
          className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[var(--color-cream-muted)]"
        >
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--color-hearth-surface)] border border-[var(--color-hearth-line)]">
            <Database className="h-3 w-3 text-[var(--color-cardamom)]" />
            recipeId: {recipe.recipeId}
          </span>
          {modelLabel && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--color-hearth-surface)] border border-[var(--color-hearth-line)]">
              <Sparkles className="h-3 w-3 text-[var(--color-saffron)]" />
              {providerLabel}: {modelLabel}
            </span>
          )}
          {recipe.s3Key && recipe.s3Key !== 'null' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--color-hearth-surface)] border border-[var(--color-hearth-line)]">
              <HardDrive className="h-3 w-3 text-[var(--color-cream-soft)]" />
              s3: {recipe.s3Key}
            </span>
          )}
          {recipe.transcribeJob && recipe.transcribeJob !== 'null' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--color-hearth-surface)] border border-[var(--color-hearth-line)]">
              <FileAudio className="h-3 w-3 text-[var(--color-cream-soft)]" />
              transcribe: {recipe.transcribeJob}
            </span>
          )}
        </div>
      </footer>
    </article>
  );
}
