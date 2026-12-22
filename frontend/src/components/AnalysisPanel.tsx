import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ACTIVE_STATUSES, ApiError, api, type Analysis, type ClaimStatus, type ProviderInfo, type RunDetail } from "../api";
import { formatDate, shortId } from "../lib/format";
import { errorText } from "../lib/text";
import { usePoll } from "../lib/usePoll";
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
 * Root Cause & Fix Assistant. An investigation report, not a chat: the user asks for an analysis
 * of the recorded evidence and gets fixed sections. Confirmed findings and hypotheses are labelled,
 * fixes are never shown as applied, and "verified" comes only from a later verification replay.
 */
export function AnalysisPanel({ run }: { run: RunDetail }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "en" | "ar";
  const navigate = useNavigate();
  const toast = useToast();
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
  const modeLabel = isAi
    ? `${t("analysis.modeAi")} · ${analysis?.provider ?? info?.provider} · ${analysis?.model ?? info?.model}`
    : t("analysis.modeRules");

  return (
    <section className="panel analysis" aria-labelledby="analysis-title" data-testid="analysis">
      <div className="panel-head">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 id="analysis-title">{t("analysis.title")}</h2>
          <span className={`mode ${isAi ? "mode-ai" : "mode-rules"}`} data-testid="analysis-mode" title={isAi ? undefined : t("analysis.modeRulesHint")}>
            {modeLabel}
          </span>
        </div>
        <div className="actions">
          {analysis && <span className="meta">{t("analysis.generated", { time: formatDate(analysis.created_at, lang) })}</span>}
          <button className={`btn ${analysis ? "btn-ghost" : "btn-primary"} btn-sm`} onClick={analyze} disabled={busy || active || loading}>
            {busy ? t("analysis.analyzing") : analysis ? t("analysis.reanalyze") : t("analysis.analyze")}
          </button>
        </div>
      </div>

      {error && <div className="alert" role="alert" style={{ margin: 14 }}>{error}</div>}

      {analysis?.fallback_reason && (
        <div className="notice" role="note" data-testid="fallback">{t("analysis.fallback", { reason: analysis.fallback_reason })}</div>
      )}
      {analysis && analysis.lang !== lang && (
        <div className="notice">
          {t("analysis.otherLang", { lang: t(`lang.${analysis.lang}`) })}{" "}
          <button className="btn btn-quiet btn-sm" onClick={analyze} disabled={busy}>{t("analysis.analyzeIn", { lang: t(`lang.${lang}`) })}</button>
        </div>
      )}

      {!analysis ? (
        <div className="panel-body">
          <p className="muted" style={{ marginTop: 0 }}>{active ? t("analysis.waitRun") : t("analysis.intro")}</p>
          {info && !info.configured && (
            <p className="note" style={{ margin: 0 }}>
              {t("analysis.modeRulesHint")} {info.problem ? t("analysis.providerProblem", { problem: info.problem }) : t("analysis.modeRulesSetup")}
            </p>
          )}
        </div>
      ) : (
        <div className="report" dir={analysis.lang === "ar" ? "rtl" : "ltr"} lang={analysis.lang}>
          <section className="rsec">
            <h3><span className="n">1</span>{t("analysis.summary")}</h3>
            <p data-testid="analysis-summary">{analysis.incident_summary}</p>
          </section>

          <section className="rsec">
            <h3><span className="n">2</span>{t("analysis.rootCause")} <Claim status={analysis.root_cause.status} /></h3>
            <p className="rc" data-testid="analysis-root">{analysis.root_cause.statement}</p>
            {analysis.root_cause.explanation && <p className="muted">{analysis.root_cause.explanation}</p>}
          </section>

          <section className="rsec">
            <h3><span className="n">3</span>{t("analysis.evidence")}</h3>
            <ul className="evlist">
              {analysis.evidence.map((e, i) => (
                <li key={i}>
                  <Claim status={e.status} />
                  <div style={{ minWidth: 0 }}>
                    <div><strong>{e.label}</strong> <span className="chip">{t(`analysis.source.${e.source}`, { defaultValue: e.source })}</span></div>
                    <div className="muted">{e.detail}</div>
                    {e.quote && <code className="quote" dir="ltr">{e.quote}</code>}
                    {e.quote_verified === false && <div className="faint" style={{ fontSize: 11.5 }}>{t("analysis.unverifiedQuote")}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="rsec">
            <h3><span className="n">4</span>{t("analysis.fix")}</h3>
            {analysis.suggested_fixes.length ? (
              <ol className="fixlist">
                {analysis.suggested_fixes.map((f, i) => (
                  <li key={i}>
                    <div><strong>{f.title}</strong> <span className="claim claim-unknown">{t("analysis.notApplied")}</span></div>
                    <div className="muted">{f.detail}</div>
                  </li>
                ))}
              </ol>
            ) : <p className="muted">{t(run.status === "passed" ? "analysis.noFix" : "analysis.noFixFound")}</p>}
            {analysis.attention.length > 0 && (
              <>
                <span className="label" style={{ display: "block", margin: "12px 0 6px" }}>{t("analysis.attention")}</span>
                <ul className="attn">
                  {analysis.attention.map((a, i) => (
                    <li key={i}>
                      <span className="chip">{t(`analysis.kind.${a.kind}`, { defaultValue: a.kind })}</span>
                      <code className="mono" dir="ltr">{a.target}</code>
                      <span className="muted">{a.reason}</span>
                      <Claim status={a.status} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="rsec">
            <h3><span className="n">5</span>{t("analysis.verificationSteps")}</h3>
            <ol className="steps">{analysis.verification_steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            <div className={`verify v-${analysis.verification.state}`} data-testid="verification" data-state={analysis.verification.state}>
              <div>
                <span className="label">{t("verify.title")}</span>
                <div>{t(`verify.state.${analysis.verification.state}`)}</div>
              </div>
              <div className="actions">
                {analysis.verification.run_id && (
                  <Link className="btn btn-quiet btn-sm" to={`/runs/${analysis.verification.run_id}`}>
                    {t("verify.viewRun")} <span className="mono ltr">#{shortId(analysis.verification.run_id)}</span>
                  </Link>
                )}
                {!["not_applicable", "verified", "in_progress", "pending"].includes(analysis.verification.state) && (
                  <button className="btn btn-ghost btn-sm" onClick={verificationReplay}><IconReplay size={13} /> {t("verify.runReplay")}</button>
                )}
              </div>
            </div>
          </section>

          <section className="rsec">
            <h3><span className="n">6</span>{t("analysis.confidence")} <Confidence level={analysis.confidence.level} /></h3>
            {analysis.confidence.rationale && <p className="muted">{analysis.confidence.rationale}</p>}
            {analysis.limitations.length > 0 && (
              <>
                <span className="label" style={{ display: "block", margin: "10px 0 4px" }}>{t("analysis.limitations")}</span>
                <ul className="limits">{analysis.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
              </>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
