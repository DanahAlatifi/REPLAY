"""Limited diagnostic mode: deterministic, rule-based analysis (no AI).

Every statement is derived from recorded evidence. Statements read directly from
the evidence are "confirmed"; statements inferred from patterns are "hypothesis".
When nothing in the evidence explains a failure, the root cause is "unknown".
Output is produced in English or Arabic; quoted technical text is never translated.
"""

import re
from datetime import datetime, timezone

from ..models import RunStatus
from .evidence import Evidence

CONFIRMED, HYPOTHESIS, UNKNOWN = "confirmed", "hypothesis", "unknown"


class Writer:
    def __init__(self, lang: str):
        self.lang = lang

    def __call__(self, en: str, ar: str, **kw) -> str:
        if self.lang == "ar":
            # Wrap inserted technical values (paths, exception names, keys) in Unicode first-strong
            # isolates (FSI ... PDI) so Latin text inside an Arabic sentence keeps its own direction
            # and the punctuation stays on the correct side. The marks are invisible.
            return ar.format(**{k: f"\u2068{v}\u2069" for k, v in kw.items()})
        return en.format(**kw)


def _ev(label, detail, source, quote=None, status=CONFIRMED):
    return {"label": label, "detail": detail, "source": source, "quote": quote, "status": status}


def _fix(title, detail):
    return {"title": title, "detail": detail, "status": "proposed", "applied": False}


def _attn(target, kind, reason, status):
    return {"target": target, "kind": kind, "reason": reason, "status": status}


def _first(pattern, text, group=1):
    m = re.search(pattern, text or "")
    return m.group(group) if m else None


def analyze(ev: Evidence, lang: str = "en") -> dict:
    T = Writer(lang)
    run = ev.run
    evidence: list[dict] = []
    fixes: list[dict] = []
    attention: list[dict] = []
    limitations: list[str] = []
    origin = ev.origin

    # ---- facts common to every analysis
    evidence.append(_ev(
        T("Scenario", "السيناريو"),
        T("{title} ({source}) ran against {target}.", "شُغِّل {title} ({source}) على {target}.",
          title=ev.scenario_title, source=ev.scenario_source, target=ev.odoo_target or run.scenario_key),
        "scenario", run.scenario_key))
    evidence.append(_ev(
        T("Expected vs observed", "المتوقع مقابل الملاحَظ"),
        T("Expected {exp}; observed {obs}.", "المتوقع {exp}، والملاحَظ {obs}.",
          exp=ev.expected or T("no error", "عدم حدوث خطأ"), obs=ev.observed or T("no error", "عدم حدوث خطأ")),
        "message", ev.observed or None))

    if ev.observed_message:
        evidence.append(_ev(T("Error message", "رسالة الخطأ"),
                            T("Odoo returned this message to the caller.", "أعاد Odoo هذه الرسالة إلى المستدعي."),
                            "message", ev.observed_message.strip()[:300]))
    if origin:
        evidence.append(_ev(
            T("Raised at", "موضع إطلاق الاستثناء"),
            T("The deepest project frame in the traceback is {loc}.", "أعمق إطار من شيفرة المشروع في التتبّع هو {loc}.",
              loc=origin.location()) if origin.is_project else
            T("The deepest frame in the traceback is {loc}, outside the project code.", "أعمق إطار في التتبّع هو {loc}، وهو خارج شيفرة المشروع.",
              loc=origin.location()),
            "server_traceback" if ev.server_traceback else "rpc_traceback", origin.code or origin.location()))
    if ev.server_type and ev.server_type != ev.observed:
        evidence.append(_ev(
            T("Original server exception", "الاستثناء الأصلي في الخادم"),
            T("Inside Odoo the failure started as {srv}; the client received {obs}.",
              "بدأ الإخفاق داخل Odoo بالاستثناء {srv}، ووصل إلى العميل على أنه {obs}.",
              srv=ev.server_type, obs=ev.observed or "—"),
            "server_evidence", ev.server_type))

    status = run.status
    obs = ev.observed_short
    summary = ""
    root = {"statement": "", "status": UNKNOWN, "explanation": ""}
    confidence = "low"

    # ---- non-failure outcomes
    if status == RunStatus.PASSED:
        summary = T("The control scenario '{t}' completed without errors.", "اكتمل سيناريو التحقق '{t}' دون أخطاء.", t=ev.scenario_title)
        root = {"statement": T("No incident: there is no failure to explain.", "لا توجد حادثة: لا يوجد إخفاق يحتاج إلى تفسير."),
                "status": CONFIRMED,
                "explanation": T("The call returned normally and matched the expected result (success).",
                                 "عاد الاستدعاء بشكل طبيعي وطابق النتيجة المتوقعة (النجاح).")}
        confidence = "high"
    elif status == RunStatus.NOT_REPRODUCED:
        summary = T("The expected failure {exp} did not occur: Odoo completed the call successfully.",
                    "لم يحدث الإخفاق المتوقع {exp}، إذ أنهى Odoo الاستدعاء بنجاح.", exp=ev.expected)
        root = {"statement": T("The failing condition was not present in this run.", "لم يكن شرط الإخفاق موجودًا في هذه العملية."),
                "status": HYPOTHESIS,
                "explanation": T("Either the defect has been fixed, or the parameters or data differ from those of the original incident. The evidence alone cannot tell which.",
                                 "إما أن الخلل قد أُصلح، أو أن المعاملات أو البيانات تختلف عن ظروف الحادثة الأصلية. ولا تكفي الأدلة وحدها لتحديد أيّهما.")}
        if ev.previous_reproduced:
            evidence.append(_ev(T("Earlier reproduction", "إعادة إنتاج سابقة"),
                                T("Run #{id} of the same scenario reproduced the failure on {at}.",
                                  "أعادت العملية ‎#{id} من السيناريو نفسه إنتاج الإخفاق في {at}.",
                                  id=ev.previous_reproduced.id[:8], at=ev.previous_reproduced.created_at.strftime("%Y-%m-%d %H:%M")),
                                "history", ev.previous_reproduced.id))
            confidence = "medium"
        fixes.append(_fix(T("Compare with the last reproducing run", "قارن مع آخر عملية أعادت إنتاج الخطأ"),
                          T("Check whether the parameters or the deployed code changed between the two runs.",
                            "تحقّق مما إذا تغيّرت المعاملات أو الشيفرة المنشورة بين العمليتين.")))
    elif status == RunStatus.INFRA_ERROR:
        reason = run.verdict_reason or ""
        summary = T("REPLAY could not prepare the target environment, so the scenario did not run.",
                    "تعذّر على REPLAY تجهيز البيئة المستهدفة، فلم يُشغَّل السيناريو.")
        evidence.append(_ev(T("Engine verdict", "حكم المحرك"), T("Reported by the replay engine.", "صادر عن محرك التشغيل."),
                            "log", reason))
        if "Cannot reach Odoo" in reason or "Connection refused" in reason:
            root = {"statement": T("The Odoo server was not reachable from the REPLAY backend.", "لم يكن خادم Odoo متاحًا للخادم الخلفي لـ REPLAY."),
                    "status": CONFIRMED,
                    "explanation": T("The connection to Odoo was refused or failed, so no request reached it.",
                                     "رُفض الاتصال بـ Odoo أو فشل، فلم يصل إليه أي طلب.")}
            fixes.append(_fix(T("Start or restart Odoo", "شغّل Odoo أو أعد تشغيله"), "docker compose ps; docker compose up -d odoo; docker compose logs odoo"))
            attention.append(_attn("odoo (docker compose service)", "component", T("Not reachable at the time of the run.", "لم يكن متاحًا وقت التشغيل."), CONFIRMED))
            confidence = "high"
        elif "Authentication failed" in reason:
            root = {"statement": T("Odoo rejected the credentials configured for REPLAY.", "رفض Odoo بيانات الدخول المضبوطة لـ REPLAY."),
                    "status": CONFIRMED, "explanation": T("Authentication returned no user id.", "لم تُرجِع المصادقة أي معرّف مستخدم.")}
            fixes.append(_fix(T("Fix ODOO_USER / ODOO_PASSWORD", "صحّح ODOO_USER وODOO_PASSWORD"),
                              T("Update .env, then run: docker compose up -d backend", "حدّث ملف ‎.env ثم نفّذ: docker compose up -d backend")))
            attention.append(_attn(".env (ODOO_USER, ODOO_PASSWORD)", "configuration", T("Credentials rejected by Odoo.", "بيانات دخول رفضها Odoo."), CONFIRMED))
            confidence = "high"
        elif "not installed" in reason:
            root = {"statement": T("The replay_lab addon is not installed in the Odoo database.", "الإضافة replay_lab غير مثبّتة في قاعدة بيانات Odoo."),
                    "status": CONFIRMED, "explanation": reason}
            fixes.append(_fix(T("Install / update the addon", "ثبّت الإضافة أو حدّثها"), "docker compose run --rm odoo-init; docker compose restart odoo"))
            attention.append(_attn("odoo/addons/replay_lab", "component", T("Addon not installed.", "الإضافة غير مثبّتة."), CONFIRMED))
            confidence = "high"
        else:
            root = {"statement": T("The environment failure is not explained by the recorded evidence.", "لا تفسّر الأدلة المسجلة إخفاق البيئة."),
                    "status": UNKNOWN, "explanation": reason}
            limitations.append(T("Check the backend and Odoo container logs for details.", "راجع سجلات حاوية الخادم الخلفي وOdoo لمزيد من التفاصيل."))
    else:
        # ---- failures: reproduced or unexpected_error
        if status == RunStatus.REPRODUCED:
            summary = T("The incident was reproduced: '{t}' raised {obs} as expected.",
                        "أُعيد إنتاج الحادثة: أطلق '{t}' الاستثناء {obs} كما كان متوقعًا.", t=ev.scenario_title, obs=ev.observed)
        else:
            summary = T("'{t}' failed differently than expected: {obs} instead of {exp}.",
                        "أخفق '{t}' بطريقة غير متوقعة: {obs} بدلًا من {exp}.",
                        t=ev.scenario_title, obs=ev.observed, exp=ev.expected or T("success", "النجاح"))
        root, confidence = _diagnose_exception(T, ev, obs, evidence, fixes, attention, limitations)

    if origin and origin.is_project and status in (RunStatus.REPRODUCED, RunStatus.UNEXPECTED_ERROR):
        attention.append(_attn(origin.short_file, "file",
                               T("Line {line}, {func}(): where the exception was raised.", "السطر {line}، الدالة {func}(): موضع إطلاق الاستثناء.",
                                 line=origin.line, func=origin.func), CONFIRMED))

    verification = _verification_steps(T, status, ev)
    if status in (RunStatus.REPRODUCED, RunStatus.UNEXPECTED_ERROR, RunStatus.NOT_REPRODUCED, RunStatus.INFRA_ERROR):
        limitations.append(T("Fixes are suggestions only. REPLAY has not changed any code or configuration.",
                             "الإصلاحات مجرد اقتراحات، ولم يغيّر REPLAY أي شيفرة أو إعدادات."))
    limitations.append(T("Limited diagnostic mode: rule-based analysis of the recorded evidence. No AI model was used.",
                         "وضع التشخيص المحدود: تحليل قائم على القواعد للأدلة المسجلة، دون استخدام أي نموذج ذكاء اصطناعي."))

    rationale = {
        "high": T("The root cause is stated directly in the recorded evidence.", "السبب الجذري مذكور مباشرة في الأدلة المسجلة."),
        "medium": T("The failure is confirmed, but the precise triggering condition is inferred.", "الإخفاق مؤكد، لكن الشرط الدقيق الذي أطلقه مستنتج."),
        "low": T("The evidence does not explain the cause; the statements above are hypotheses or unknown.", "لا تفسّر الأدلة السبب، فالعبارات أعلاه فرضيات أو غير معروفة."),
    }[confidence]

    return {
        "mode": "rules",
        "provider": None,
        "model": None,
        "fallback_reason": None,
        "lang": lang,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "run_status": status,
        "incident_summary": summary,
        "root_cause": root,
        "evidence": evidence,
        "suggested_fixes": fixes,
        "attention": attention,
        "verification_steps": verification,
        "confidence": {"level": confidence, "rationale": rationale},
        "limitations": limitations,
    }


def _diagnose_exception(T, ev: Evidence, obs, evidence, fixes, attention, limitations):
    msg = ev.observed_message or ""
    smsg = ev.server_message
    origin = ev.origin
    where = origin.location() if origin else T("an unknown location", "موضع غير معروف")

    if ev.server_type and "UniqueViolation" in ev.server_type:
        constraint = _first(r'unique constraint "([^"]+)"', smsg)
        key_match = re.search(r"Key \((.+?)\)=\((.+?)\)", smsg)
        key = key_match.group(0) if key_match else None
        evidence.append(_ev(T("Database error", "خطأ قاعدة البيانات"),
                            T("PostgreSQL rejected the insert.", "رفضت PostgreSQL عملية الإدراج."), "server_evidence",
                            (key or smsg.splitlines()[0])[:200]))
        fixes.append(_fix(T("Prevent duplicate inserts", "امنع الإدراج المكرر"),
                          T("Check for an existing record with the same value before creating, or make the import/submit idempotent.",
                            "تحقّق من وجود سجل بالقيمة نفسها قبل الإنشاء، أو اجعل عملية الاستيراد/الإرسال قابلة للتكرار دون أثر.")))
        fixes.append(_fix(T("Surface a clear message", "اعرض رسالة واضحة"),
                          T("Catch the duplicate case in the business method and raise a UserError naming the conflicting value.",
                            "التقط حالة التكرار في دالة العمل وأطلق UserError يذكر القيمة المتعارضة.")))
        if constraint:
            attention.append(_attn(f"{constraint} (_sql_constraints)", "configuration",
                                   T("The constraint that rejected the value.", "القيد الذي رفض القيمة."), CONFIRMED))
        return ({"statement": T("A duplicate value violated the database unique constraint {c}.", "انتهكت قيمة مكررة قيد التفرّد {c} في قاعدة البيانات.", c=constraint or "UNIQUE"),
                 "status": CONFIRMED,
                 "explanation": T("PostgreSQL raised UniqueViolation on INSERT; Odoo's RPC layer converted it to {obs} for the client.",
                                  "أطلقت PostgreSQL الاستثناء UniqueViolation عند الإدراج، وحوّلته طبقة RPC في Odoo إلى {obs} للعميل.", obs=ev.observed)}, "high")

    if ev.server_type and "NotNullViolation" in ev.server_type:
        column = _first(r'null value in column "([^"]+)"', smsg)
        evidence.append(_ev(T("Database error", "خطأ قاعدة البيانات"), T("PostgreSQL rejected an empty mandatory column.", "رفضت PostgreSQL عمودًا إلزاميًا فارغًا."),
                            "server_evidence", smsg.splitlines()[0][:200]))
        fixes.append(_fix(T("Provide the mandatory value", "وفّر القيمة الإلزامية"),
                          T("Set {c} before create(), give the field a default, or validate the input earlier with a clear message.",
                            "عيّن {c} قبل create()، أو امنح الحقل قيمة افتراضية، أو تحقّق من المدخلات مبكرًا برسالة واضحة.", c=column or T("the field", "الحقل"))))
        if column:
            attention.append(_attn(f"field {column}", "component", T("Mandatory column left empty.", "عمود إلزامي تُرك فارغًا."), CONFIRMED))
        return ({"statement": T("A mandatory field ({c}) was saved empty.", "حُفظ حقل إلزامي ({c}) فارغًا.", c=column or "?"),
                 "status": CONFIRMED,
                 "explanation": T("The NOT NULL constraint in PostgreSQL rejected the INSERT; the client received {obs}.",
                                  "رفض قيد NOT NULL في PostgreSQL عملية الإدراج، ووصل إلى العميل {obs}.", obs=ev.observed)}, "high")

    if obs == "ValidationError":
        fixes.append(_fix(T("Validate the input before saving", "تحقّق من المدخلات قبل الحفظ"),
                          T("Reject invalid values in the form or the calling code so users get the message before the transaction starts.",
                            "ارفض القيم غير الصالحة في النموذج أو في الشيفرة المستدعية ليصل المستخدمَ الإشعارُ قبل بدء المعاملة.")))
        fixes.append(_fix(T("Review the constraint rule", "راجع قاعدة القيد"),
                          T("If the rejected value should be allowed, adjust the @api.constrains method at {w}.",
                            "إن كان ينبغي قبول القيمة المرفوضة، فعدّل دالة ‎@api.constrains في {w}.", w=where)))
        return ({"statement": T("A validation rule rejected the submitted data: {m}", "رفضت قاعدةُ تحقق البياناتِ المرسلة: {m}", m=msg.strip()[:200]),
                 "status": CONFIRMED,
                 "explanation": T("Odoo raised ValidationError and rolled the transaction back. The rule and its message are in the evidence.",
                                  "أطلق Odoo الاستثناء ValidationError وتراجع عن المعاملة. القاعدة ورسالتها موجودتان في الأدلة.")}, "high" if origin else "medium")

    if obs == "AccessError":
        model = _first(r"\(([a-z0-9_.]+)\) records", msg)
        verb = _first(r"not allowed to (\w+)", msg)
        fixes.append(_fix(T("Grant the right deliberately, or keep it denied", "امنح الصلاحية عن قصد أو أبقِها ممنوعة"),
                          T("If this user should have access, add an ir.model.access line for the right group; otherwise the denial is correct and the caller must not attempt the operation.",
                            "إن كان ينبغي لهذا المستخدم الوصول، فأضف سطر ir.model.access للمجموعة المناسبة؛ وإلا فالرفض صحيح وعلى المستدعي ألا يحاول تنفيذ العملية.")))
        if model:
            attention.append(_attn("security/ir.model.access.csv", "configuration",
                                   T("Access rules for {m}.", "قواعد الوصول إلى {m}.", m=model), HYPOTHESIS))
        return ({"statement": T("Odoo's access control denied '{v}' on {m} for the calling user.", "منع نظام التحكم بالوصول في Odoo العملية '{v}' على {m} للمستخدم المستدعي.",
                                v=verb or "?", m=model or "?"),
                 "status": CONFIRMED,
                 "explanation": T("No access rule grants this operation to any group of the user.", "لا توجد قاعدة وصول تمنح هذه العملية لأي مجموعة ينتمي إليها المستخدم.")}, "high")

    if obs == "MissingError":
        rec = _first(r"Record: ([a-z0-9_.]+\(\d+,?\))", msg)
        fixes.append(_fix(T("Guard against stale ids", "احمِ الشيفرة من المعرّفات القديمة"),
                          T("Use record.exists() before reading, and handle the empty case with a clear message.",
                            "استخدم record.exists() قبل القراءة، وتعامل مع الحالة الفارغة برسالة واضحة.")))
        fixes.append(_fix(T("Find where the id came from", "اعرف مصدر المعرّف"),
                          T("Check links, bookmarks, cached values or concurrent deletions that keep the old id.",
                            "راجع الروابط والإشارات المرجعية والقيم المخزنة مؤقتًا أو عمليات الحذف المتزامنة التي تحتفظ بالمعرّف القديم.")))
        return ({"statement": T("The code read a record that does not exist: {r}", "قرأت الشيفرة سجلًا غير موجود: {r}", r=rec or "?"),
                 "status": CONFIRMED,
                 "explanation": T("Why the id is stale (deleted, never created, or wrong) is not in the evidence.",
                                  "سبب قِدم المعرّف (محذوف أو لم يُنشأ أصلًا أو خاطئ) غير موجود في الأدلة.")}, "medium")

    if obs == "UserError":
        fixes.append(_fix(T("Make the action idempotent", "اجعل الإجراء آمنًا عند التكرار"),
                          T("Disable the button after the first click, or return early when the document is already in the target state.",
                            "عطّل الزر بعد النقرة الأولى، أو أعِد مبكرًا إذا كان المستند في الحالة المطلوبة أصلًا.")))
        return ({"statement": T("A business rule refused the operation: {m}", "رفضت قاعدةُ عمل العمليةَ: {m}", m=msg.strip()[:200]),
                 "status": CONFIRMED,
                 "explanation": T("The rule raised UserError at {w}. Why the action was sent again (double click, retry) is a hypothesis.",
                                  "أطلقت القاعدة UserError في {w}. أما سبب إرسال الإجراء مرة أخرى (نقرة مزدوجة أو إعادة محاولة) فهو فرضية.", w=where)}, "high")

    if obs == "ZeroDivisionError":
        code = origin.code if origin else ""
        divisor = _first(r"/\s*([\w.\[\]'\"]+)", code)
        fixes.append(_fix(T("Guard the divisor", "احمِ المقسوم عليه"),
                          T("At {w}, return a safe value or raise a UserError when {d} is 0.",
                            "في {w}، أعِد قيمة آمنة أو أطلق UserError عندما تكون قيمة {d} صفرًا.", w=where, d=divisor or T("the divisor", "المقسوم عليه"))))
        fixes.append(_fix(T("Add a regression test", "أضف اختبار تراجع"),
                          T("Cover the zero case in the addon tests so the defect cannot return.", "غطِّ حالة الصفر في اختبارات الإضافة كي لا يعود الخلل.")))
        return ({"statement": T("Unguarded division by zero in {w}.", "قسمة على صفر دون حماية في {w}.", w=where),
                 "status": CONFIRMED if origin else HYPOTHESIS,
                 "explanation": T("The expression `{c}` divides by {d}, which was 0 for this input.",
                                  "التعبير `{c}` يقسم على {d}، وكانت قيمته صفرًا لهذه المدخلات.", c=code or "?", d=divisor or "?")}, "high" if origin else "medium")

    if obs == "KeyError":
        key = msg.strip().strip("'\"")
        fixes.append(_fix(T("Add the missing configuration", "أضف الإعداد المفقود"),
                          T("Define a value for '{k}' where the mapping is configured.", "عرّف قيمة لـ '{k}' حيث تُضبط جداول القيم.", k=key)))
        fixes.append(_fix(T("Handle unknown keys explicitly", "تعامل مع المفاتيح غير المعروفة صراحةً"),
                          T("At {w}, use .get() and raise a clear UserError listing the supported keys.",
                            "في {w}، استخدم ‎.get()‎ وأطلق UserError واضحًا يذكر المفاتيح المدعومة.", w=where)))
        if origin and "fx_rates" in (ev.server_traceback or "") + (origin.code or ""):
            attention.append(_attn("ir.config_parameter: replay_lab.fx_rates", "configuration", T("The mapping that lacks the key.", "جدول القيم الذي ينقصه المفتاح."), HYPOTHESIS))
        return ({"statement": T("The key '{k}' is missing from the mapping read in {w}.", "المفتاح '{k}' غير موجود في جدول القيم المقروء في {w}.", k=key, w=where),
                 "status": CONFIRMED if origin else HYPOTHESIS,
                 "explanation": T("A dictionary lookup failed. That the value should come from configuration is a hypothesis based on the code line.",
                                  "فشل البحث في القاموس. أما أن القيمة يجب أن تأتي من الإعدادات فهو فرضية مبنية على سطر الشيفرة.")}, "medium")

    if ev.observed == "replay.ClientTimeout":
        timeout = (ev.run.params or {}).get("client_timeout")
        srv_ms = ev.server.get("duration_ms")
        if srv_ms:
            evidence.append(_ev(T("Server duration", "مدة عمل الخادم"),
                                T("The server finished after {ms} ms.", "أنهى الخادم عمله بعد {ms} ملّي ثانية.", ms=srv_ms), "server_evidence", str(srv_ms)))
        else:
            limitations.append(T("The server had not recorded its result when evidence was collected.", "لم يكن الخادم قد سجّل نتيجته عند جمع الأدلة."))
        fixes.append(_fix(T("Make the operation faster or asynchronous", "اجعل العملية أسرع أو غير متزامنة"),
                          T("Optimise the slow work, or run it as a background job and return immediately.", "حسّن العمل البطيء، أو شغّله كمهمة في الخلفية وأعِد الرد فورًا.")))
        fixes.append(_fix(T("Align timeouts", "وفّق بين المهل"),
                          T("If the duration is legitimate, raise the client timeout above the expected server time.", "إن كانت المدة مبرّرة، فارفع مهلة العميل فوق زمن الخادم المتوقع.")))
        return ({"statement": T("The server took longer than the client timeout ({t} s).", "استغرق الخادم وقتًا أطول من مهلة العميل ({t} ث).", t=timeout or "?"),
                 "status": CONFIRMED,
                 "explanation": T("The client stopped waiting; the server may still have completed the work afterwards.",
                                  "توقّف العميل عن الانتظار، وربما أكمل الخادم العمل بعد ذلك.")}, "high" if srv_ms else "medium")

    limitations.append(T("No diagnostic rule matches {o}; a review of the traceback is needed.", "لا توجد قاعدة تشخيص تطابق {o}، ويلزم فحص التتبّع.", o=ev.observed or "—"))
    return ({"statement": T("The cause of {o} is not determined by the recorded evidence.", "لا تحدّد الأدلة المسجلة سبب {o}.", o=ev.observed or "—"),
             "status": UNKNOWN,
             "explanation": T("The exception was raised at {w}; inspect that code with the traceback.", "أُطلق الاستثناء في {w}؛ افحص تلك الشيفرة مع التتبّع.", w=where)}, "low")


def _verification_steps(T, status, ev: Evidence) -> list[str]:
    if status == RunStatus.PASSED:
        return [T("No verification needed. Re-run this control scenario after environment changes.",
                  "لا حاجة إلى تحقق. أعد تشغيل سيناريو التحقق هذا بعد أي تغيير في البيئة.")]
    if status == RunStatus.INFRA_ERROR:
        return [T("Fix the environment problem above.", "أصلح مشكلة البيئة المذكورة أعلاه."),
                T("Check that Odoo, PostgreSQL and the Replay API show as ready in the Environment panel.", "تأكد من ظهور Odoo وPostgreSQL وواجهة REPLAY بحالة جاهز في لوحة البيئة."),
                T("Run this scenario again. The result must be a real verdict (reproduced or not reproduced), not an environment error.",
                  "شغّل هذا السيناريو مرة أخرى. يجب أن تكون النتيجة حكمًا فعليًا (أُعيد إنتاجه أو لم يتكرر) لا خطأ في البيئة.")]
    steps = [
        T("Apply the change in your code or configuration. REPLAY does not modify source code.", "طبّق التغيير في الشيفرة أو الإعدادات. لا يعدّل REPLAY الشيفرة المصدرية."),
        T("Reload the addon: docker compose run --rm odoo-init, then docker compose restart odoo.",
          "أعد تحميل الإضافة: docker compose run --rm odoo-init، ثم docker compose restart odoo."),
        T("Run a verification replay of this run (same scenario and parameters).", "شغّل إعادة تحقق لهذه العملية (السيناريو والمعاملات نفسها)."),
    ]
    if status == RunStatus.NOT_REPRODUCED:
        steps = [T("Run a verification replay with the parameters of the last reproducing run.", "شغّل إعادة تحقق بمعاملات آخر عملية أعادت إنتاج الخطأ."),
                 T("Repeat it after a restart to rule out data that changed between runs.", "كرّرها بعد إعادة التشغيل لاستبعاد بيانات تغيّرت بين العمليات.")]
    else:
        if status == RunStatus.UNEXPECTED_ERROR:
            steps.append(T("The fix is verified only when that replay gives the expected result: {exp}. The same unexpected error means the failure is still present.",
                           "لا يُعدّ الإصلاح مُتحقَّقًا منه إلا إذا أعطت إعادة التشغيل النتيجة المتوقعة: {exp}. أما تكرار الخطأ غير المتوقع نفسه فيعني أن الإخفاق ما زال قائمًا.",
                           exp=ev.expected or T("no error", "عدم حدوث خطأ")))
        else:
            steps.append(T("The fix is verified only when that replay ends as 'Not reproduced'. A 'Reproduced' result means the failure is still present.",
                           "لا يُعدّ الإصلاح مُتحقَّقًا منه إلا إذا انتهت إعادة التشغيل بنتيجة 'لم يتكرر'. أما نتيجة 'أُعيد إنتاجه' فتعني أن الإخفاق ما زال قائمًا."))
        steps.append(T("Run the addon tests: .\\scripts\\test.ps1 -Odoo", "شغّل اختبارات الإضافة: ‎.\\scripts\\test.ps1 -Odoo"))
    return steps
