import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ACTIVE_STATUSES, ApiError, api, type Analysis, type ClaimStatus, type ProviderInfo, type RunDetail } from "../api";
import { formatDate, shortId } from "../lib/format";
import { errorText } from "../lib/text";
import { usePoll } from "../lib/usePoll";
import { useRunBlock } from "./Environment";
import { IconReplay } from "./Icons";
import { useToast } from "./Toast";

function Claim({ status }: { status: ClaimStatus }) {
  const { t } = useTranslation();
  return <span className={`claim claim-${status}`}>{t(`analysis.claim.${status}`)}</span>;
}

function Confidence({ level }: { level: Analysis["confidence"]["level"] }) {
  const { t } = useTranslation();
  const n = { low: 1, medium: 2, high: 3 }[level] ?? 1;
  return (
    <span className="conf" data-level={level}>
      <i aria-hidden="true">{[1, 2, 3].map((i) => <b key={i} className={i <= n ? "on" : undefined} />)}</i>
      {t(`analysis.level.${level}`)}
    </span>
  );
}

/**
 * What a developer needs next comes first: cause, fix, verify. The summary, quoted evidence and
 * limits stay one click away.
 *
 * Root Cause & Fix Assistant. An investigation report, not a chat: the user asks for an analysis
 * of the recorded evidence and gets fixed sections. Confirmed findings and hypotheses are labelled,
 * fixes are never shown as applied, and "verified" comes only from a later verification replay.
 */
export function AnalysisPanel({ run }: { run: RunDetail }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "en" | "ar";
  const navigate = useNavigate();
  const toast = useToast();
  const blocked = useRunBlock();
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider = usePoll<ProviderInfo>(() => api.analysisProvider(), []);
  const active = ACTIVE_STATUSES.includes(run.status);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.analysis(run.id, lang)
      .then((a) => { if (!cancelled) setAnalysis(a && a.root_cause ? a : null); })
      .catch((e) => { if (!cancelled && !(e instanceof ApiError && e.status === 404)) setError(errorText(t, e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [run.id, lang, t]);

  async function analyze() {
    setBusy(true);
    setError(null);
    try {
      setAnalysis(await api.analyze(run.id, lang));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  }

  async function verificationReplay() {
    try {
      const next = await api.replay(run.id);
      toast(t("toast.queued"));
      navigate(`/runs/${next.id}`);
    } catch (e) {
      toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
    }
  }

  const info = provider.data;
  const isAi = analysis ? analysis.mode === "ai" : info?.mode === "ai";
  const reportLang = analysis ? { dir: analysis.lang === "ar" ? "rtl" : "ltr", lang: analysis.lang } : {};
  const modeLabel = isAi
    ? `${t("analysis.modeAi")} · ${analysis?.provider ?? info?.provider} · ${analysis?.model ?? info?.model}`
    : t("analysis.modeRules");

  const modeTag = (
    <span className={`mode ${isAi ? "mode-ai" : "mode-rules"}`} data-testid="analysis-mode" title={isAi ? undefined : t("analysis.modeRulesHint")}>{modeLabel}</span>
  );

  if (!analysis) {
    return (
      <section className="an" aria-labelledby="analysis-title" data-testid="analysis">
        <div>
          <h2 id="analysis-title">{t("analysis.title")}</h2>
          <p className="muted" style={{ margin: "6px 0 14px" }}>{active ? t("analysis.waitRun") : t("analysis.intro")}</p>
          {error && <div className="alert" role="alert">{error}</div>}
          <div className="actions">
            <button className="btn btn-primary" onClick={analyze} disabled={busy || active || loading}>{busy ? t("analysis.analyzing") : t("analysis.analyze")}</button>
            {modeTag}
          </div>
          {info && !info.configured && (
            <p className="note" style={{ marginTop: 12 }}>
              {t("analysis.modeRulesHint")} {info.problem ? t("analysis.providerProblem", { problem: info.problem }) : t("analysis.modeRulesSetup")}
            </p>
          )}
        </div>
      </section>
    );
  }

  const { verification } = analysis;
  return (
    <section className="an" aria-label={t("analysis.title")} data-testid="analysis">
      {error && <div className="alert" role="alert" style={{ margin: 0 }}>{error}</div>}
      {analysis.fallback_reason && (
        <div className="notice" role="note" data-testid="fallback">{t("analysis.fallback", { reason: analysis.fallback_reason })}</div>
      )}
      {analysis.lang !== lang && (
        <div className="notice">
          <span>{t("analysis.otherLang", { lang: t(`lang.${analysis.lang}`) })}</span>{" "}
          <button className="btn btn-quiet btn-sm" onClick={analyze} disabled={busy}>{t("analysis.analyzeIn", { lang: t(`lang.${lang}`) })}</button>
        </div>
      )}

      <section>
        <h2>{t("analysis.rootCause")} <Claim status={analysis.root_cause.status} /></h2>
        <div {...reportLang}>
          <p className="rc" data-testid="analysis-root">{analysis.root_cause.statement}</p>
          {analysis.root_cause.explanation && <p className="muted" style={{ marginTop: 4 }}>{analysis.root_cause.explanation}</p>}
        </div>
      </section>

      <section>
        <h2>{t("analysis.fix")} {analysis.suggested_fixes.length > 0 && <span className="claim claim-unknown">{t("analysis.notApplied")}</span>}</h2>
        {analysis.suggested_fixes.length ? (
          <ol className="fixlist" {...reportLang}>
            {analysis.suggested_fixes.map((f, i) => <li key={i}><strong>{f.title}</strong><div className="muted">{f.detail}</div></li>)}
          </ol>
        ) : <p className="muted" style={{ marginTop: 6 }}>{t(run.status === "passed" ? "analysis.noFix" : "analysis.noFixFound")}</p>}
      </section>

      <section className={`verify v-${verification.state}`} data-testid="verification" data-state={verification.state}>
        <h2>{t("verify.title")}</h2>
        <p className="muted" style={{ marginTop: 6 }}>{t(`verify.state.${verification.state}`)}</p>
        <div className="actions">
          {!["not_applicable", "verified", "in_progress", "pending"].includes(verification.state) && (
            <button className="btn btn-ghost" onClick={verificationReplay} disabled={!!blocked} title={blocked ?? undefined}><IconReplay size={13} /> {t("verify.runReplay")}</button>
          )}
          {verification.run_id && (
            <Link className="btn btn-quiet" to={`/runs/${verification.run_id}`}>
              {t("verify.viewRun")} <span className="mono ltr">#{shortId(verification.run_id)}</span>
            </Link>
          )}
        </div>
      </section>

      <details>
        <summary>{t("analysis.more")}</summary>
        <div {...reportLang}>
          <section className="rsec">
            <h3>{t("analysis.summary")}</h3>
            <p data-testid="analysis-summary">{analysis.incident_summary}</p>
          </section>
          <section className="rsec">
            <h3>{t("analysis.evidence")}</h3>
            <ul className="evlist">
              {analysis.evidence.map((e, i) => (
                <li key={i}>
                  <Claim status={e.status} />
                  <div style={{ minWidth: 0 }}>
                    <div><strong>{e.label}</strong> <span className="faint" style={{ fontSize: 12.5 }}>{t(`analysis.source.${e.source}`, { defaultValue: e.source })}</span></div>
                    <div className="muted">{e.detail}</div>
                    {e.quote && <code className="quote" dir="ltr">{e.quote}</code>}
                    {e.quote_verified === false && <div className="faint" style={{ fontSize: 11.5 }}>{t("analysis.unverifiedQuote")}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
          {analysis.attention.length > 0 && (
            <section className="rsec">
              <h3>{t("analysis.attention")}</h3>
              <ul className="attn">
                {analysis.attention.map((a, i) => (
                  <li key={i}>
                    <span className="chip">{t(`analysis.kind.${a.kind}`, { defaultValue: a.kind })}</span>
                    <code className="mono" dir="ltr">{a.target}</code>
                    <Claim status={a.status} />
                    <span className="muted">{a.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="rsec">
            <h3>{t("analysis.verificationSteps")}</h3>
            <ol className="steps">{analysis.verification_steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          </section>
          <section className="rsec">
            <h3>{t("analysis.confidence")} <Confidence level={analysis.confidence.level} /></h3>
            {analysis.confidence.rationale && <p className="muted">{analysis.confidence.rationale}</p>}
            {analysis.limitations.length > 0 && <ul className="limits" aria-label={t("analysis.limitations")}>{analysis.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          </section>
        </div>
      </details>

      <div className="actions">
        {modeTag}
        <span className="faint" style={{ fontSize: 12.5 }}>{t("analysis.generated", { time: formatDate(analysis.created_at, lang) })}</span>
        <button className="btn btn-quiet btn-sm" onClick={analyze} disabled={busy || active}>{busy ? t("analysis.analyzing") : t("analysis.reanalyze")}</button>
      </div>
    </section>
  );
}
