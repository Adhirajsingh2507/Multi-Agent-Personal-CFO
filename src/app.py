"""Gradio UI (fallback) -- reliable public URL via share=True, now with DASHBOARD
EDITING.

Runs in-process, so it calls the shared service + mutable store directly (no HTTP,
no tunnel-mount). Everything behind it is unchanged: intent routing, multi-turn
conversation, deterministic engine, Judge reflection, special-token scrubbing.

Tabs:
  * AI Advisor -- multi-turn chat + agent-activity/Judge panel (session kept in state)
  * Dashboard  -- read-only financial snapshot (deterministic)
  * Edit Data  -- profile fields + editable transaction/bill/investment tables,
                  validated with the same Pydantic schemas, then written to the
                  store so the engine + next answer use the new values immediately.

Launch: python app.py   (add GRADIO_SHARE=1 or call .launch(share=True))
"""

from __future__ import annotations

import gradio as gr
from pydantic import ValidationError

import financial_store as store
import service
from formatting import fmt_inr, fmt_pct
from schemas import BillIn, InvestmentIn, ProfilePatch, TransactionIn


def _chatbot(**kw):
    try:
        return gr.Chatbot(type="messages", **kw)
    except TypeError:
        return gr.Chatbot(**kw)


# ---------- advisor ----------
def render_trace(a: dict) -> str:
    v = a.get("judge_verdict") or {}
    lines = [f"**Intent:** `{a.get('intent','?')}` · **Gemma generations:** {a.get('gemma_calls',0)}", "", "**Agents**"]
    agents = [s for s in a.get("trace", []) if s.get("step") == "agent"]
    if agents:
        for s in agents:
            lines.append(f"- ✅ **{s.get('agent')}** — {s.get('summary','')}")
    else:
        lines.append("- _(deterministic fast path — no agents needed)_")
    yn = lambda b: "✅ Yes" if b else ("—" if b is None else "❌ No")
    lines += ["", "**Judge · Reflection**",
              f"- Response valid: {yn(v.get('response_ok'))}",
              f"- Transaction safe: {yn(v.get('transaction_safe'))}",
              f"- Risk: `{(v.get('risk_level') or 'n/a').upper()}`",
              f"- Confidence: **{round((a.get('confidence') or 0)*100)}%**"]
    if v.get("advisories"):
        lines += ["", "**Advisories**"] + [f"- ⚠️ {x}" for x in v["advisories"]]
    return "\n".join(lines)


def on_send(message, history, session_id):
    history = history or []
    if not (message or "").strip():
        return history, "", session_id, "_Ask a question to see agent activity._"
    if not session_id:
        session_id = service.new_session()["session_id"]
    a = service.advise(message, session_id=session_id)
    history = history + [{"role": "user", "content": message},
                         {"role": "assistant", "content": a["answer"]}]
    return history, "", session_id, render_trace(a)


def new_chat(session_id):
    if session_id:
        try: service.clear_session(session_id)
        except Exception: pass
    return [], service.new_session()["session_id"], "_New conversation started._"


# ---------- dashboard ----------
def dashboard_md() -> str:
    d = service.dashboard()
    b, ef, iv, c = d["budget"], d["emergency_fund"], d["investments"], d["cibil"]
    cats = "\n".join(f"| {k} | {fmt_inr(v)} |" for k, v in b["by_category"].items())
    bills = "\n".join(f"| {x['name']} | {fmt_inr(x['amount'])} | {x['days_until']}d | "
                      f"{'auto' if x['autopay'] else 'manual'} |" for x in d["bills"]["upcoming_bills"])
    holds = "\n".join(f"| {x['instrument']} | {fmt_inr(x['value'])} | "
                      f"{'liquid' if x['liquid'] else 'locked'} |" for x in iv["holdings"])
    ratio = d.get("emi_to_income_pct")
    return f"""
### {d['profile']['name']} · financial position

| Metric | Value |
|---|---|
| Monthly income | **{fmt_inr(b['income'])}** |
| Monthly expenses | {fmt_inr(b['expenses'])} |
| Disposable | **{fmt_inr(b['disposable'])}** |
| Savings | {fmt_inr(d['profile']['savings_balance'])} |
| CIBIL | **{c['score']}** ({c['band']}) |
| Emergency fund | {fmt_inr(ef['emergency_fund'])} · {ef['months_covered_display']} mo ({'healthy' if ef['adequate'] else 'attention'}) |
| Existing EMI | {fmt_inr(d['existing_emi'])} ({fmt_pct(ratio)} of income) |

**Spending by category**

| Category | Amount |
|---|---|
{cats}

**Upcoming bills — {fmt_inr(d['bills']['total_upcoming'])}**

| Bill | Amount | Due in | Pay |
|---|---|---|---|
{bills}

**Investments — {fmt_inr(iv['total_invested'])} (SIP {fmt_inr(iv['monthly_sip'])}/mo)**

| Instrument | Value | Liquidity |
|---|---|---|
{holds}
"""


# ---------- edit helpers ----------
def _rows(df):
    """Normalize a Gradio Dataframe value (pandas or list) to a list of row-lists."""
    if df is None:
        return []
    if hasattr(df, "values"):          # pandas DataFrame
        return [list(r) for r in df.values.tolist()]
    return [list(r) for r in df]


def _truthy(x):
    return str(x).strip().lower() in {"1", "true", "yes", "y", "auto"}


def txn_rows():
    return [[t["date"], t["merchant"], t["category"], t["amount"]] for t in store.transactions()]

def bill_rows():
    return [[b["name"], b["due_date"], b["amount"], "yes" if b["autopay"] else "no"] for b in store.bills()]

def inv_rows():
    return [[i["instrument"], i["value"], i["monthly_contribution"], "yes" if i["liquid"] else "no"]
            for i in store.investments()]


def save_profile(name, income, savings, emergency, cibil, currency):
    try:
        p = ProfilePatch(name=name, monthly_income=income, savings_balance=savings,
                         emergency_fund=emergency, credit_score=int(cibil), currency=currency)
    except ValidationError as e:
        return "❌ " + "; ".join(d["msg"] for d in e.errors()), gr.update()
    store.patch_profile(p.model_dump(exclude_unset=True))
    return "✅ Profile saved.", dashboard_md()


def save_txns(df):
    rows, out = _rows(df), []
    try:
        for i, r in enumerate(rows, 1):
            if not any(str(x).strip() for x in r):   # skip blank rows
                continue
            out.append(TransactionIn(date=str(r[0]), merchant=str(r[1]),
                                     category=str(r[2]), amount=float(r[3])).model_dump())
    except (ValidationError, ValueError, IndexError) as e:
        return f"❌ Row {i}: {e if isinstance(e,(ValueError,IndexError)) else e.errors()[0]['msg']}", gr.update()
    store.replace("transactions", out)
    return f"✅ Saved {len(out)} transactions.", dashboard_md()


def save_bills(df):
    rows, out = _rows(df), []
    try:
        for i, r in enumerate(rows, 1):
            if not any(str(x).strip() for x in r):
                continue
            out.append(BillIn(name=str(r[0]), due_date=str(r[1]), amount=float(r[2]),
                              autopay=_truthy(r[3])).model_dump())
    except (ValidationError, ValueError, IndexError) as e:
        return f"❌ Row {i}: {e if isinstance(e,(ValueError,IndexError)) else e.errors()[0]['msg']}", gr.update()
    store.replace("bills", out)
    return f"✅ Saved {len(out)} bills.", dashboard_md()


def save_invs(df):
    rows, out = _rows(df), []
    try:
        for i, r in enumerate(rows, 1):
            if not any(str(x).strip() for x in r):
                continue
            out.append(InvestmentIn(instrument=str(r[0]), value=float(r[1]),
                                    monthly_contribution=float(r[2]), liquid=_truthy(r[3])).model_dump())
    except (ValidationError, ValueError, IndexError) as e:
        return f"❌ Row {i}: {e if isinstance(e,(ValueError,IndexError)) else e.errors()[0]['msg']}", gr.update()
    store.replace("investments", out)
    return f"✅ Saved {len(out)} investments.", dashboard_md()


def reset_all():
    store.reset()
    p = store.profile()
    return ("✅ Demo data reset.", dashboard_md(),
            p["name"], p["monthly_income"], p["savings_balance"], p["emergency_fund"],
            p["credit_score"], p["currency"], txn_rows(), bill_rows(), inv_rows())


EXAMPLES = ["Can I afford a ₹90,000 iPhone?", "Why not?", "What if it cost ₹50,000?",
            "What is my CIBIL score?", "Is it safe to pay on apple-sale-90off.xyz?",
            "What are my upcoming bills?"]


def build() -> gr.Blocks:
    with gr.Blocks(title="Multi-Agent Personal CFO", theme=gr.themes.Soft()) as demo:
        gr.Markdown("# 🧠 Multi-Agent Personal CFO — powered by Gemma 4\n"
                    "Orchestrator plans specialist agents · deterministic engine does the math · "
                    "Judge validates (Reflection). Edit your data in the **Edit Data** tab and every "
                    "number + answer updates instantly.")
        session = gr.State(None)

        with gr.Tab("AI Advisor"):
            with gr.Row():
                with gr.Column(scale=3):
                    chat = _chatbot(height=460, label="Conversation")
                    with gr.Row():
                        msg = gr.Textbox(placeholder="Ask a financial question…", scale=8,
                                         show_label=False, autofocus=True)
                        send = gr.Button("Ask", variant="primary", scale=1)
                    gr.Examples(EXAMPLES, inputs=msg)
                    new = gr.Button("New conversation")
                with gr.Column(scale=2):
                    trace = gr.Markdown("_Ask a question to see agent activity._")
            for trig in (send.click, msg.submit):
                trig(on_send, [msg, chat, session], [chat, msg, session, trace])
            new.click(new_chat, [session], [chat, session, trace])

        with gr.Tab("Dashboard"):
            dash = gr.Markdown(dashboard_md())
            gr.Button("Refresh").click(lambda: dashboard_md(), None, dash)

        with gr.Tab("Edit Data"):
            gr.Markdown("### Profile")
            p = store.profile()
            with gr.Row():
                f_name = gr.Textbox(p["name"], label="Name")
                f_income = gr.Number(p["monthly_income"], label="Monthly income (₹)")
                f_savings = gr.Number(p["savings_balance"], label="Savings (₹)")
            with gr.Row():
                f_ef = gr.Number(p["emergency_fund"], label="Emergency fund (₹)")
                f_cibil = gr.Number(p["credit_score"], label="CIBIL (300–900)", precision=0)
                f_cur = gr.Textbox(p["currency"], label="Currency")
            save_p = gr.Button("Save profile", variant="primary")

            gr.Markdown("### Transactions (edit cells, add/remove rows)")
            t_df = gr.Dataframe(value=txn_rows(), headers=["date", "merchant", "category", "amount"],
                                datatype=["str", "str", "str", "number"], row_count=(1, "dynamic"),
                                col_count=(4, "fixed"), interactive=True)
            save_t = gr.Button("Save transactions")

            gr.Markdown("### Upcoming bills")
            b_df = gr.Dataframe(value=bill_rows(), headers=["name", "due_date", "amount", "autopay(yes/no)"],
                                datatype=["str", "str", "number", "str"], row_count=(1, "dynamic"),
                                col_count=(4, "fixed"), interactive=True)
            save_b = gr.Button("Save bills")

            gr.Markdown("### Investments")
            i_df = gr.Dataframe(value=inv_rows(), headers=["instrument", "value", "sip/mo", "liquid(yes/no)"],
                                datatype=["str", "number", "number", "str"], row_count=(1, "dynamic"),
                                col_count=(4, "fixed"), interactive=True)
            save_i = gr.Button("Save investments")

            with gr.Row():
                reset_btn = gr.Button("Reset demo data", variant="stop")
            status = gr.Markdown("")
            dash_mirror = gr.Markdown("")   # shows refreshed dashboard after an edit

            save_p.click(save_profile, [f_name, f_income, f_savings, f_ef, f_cibil, f_cur],
                         [status, dash_mirror]).then(lambda: dashboard_md(), None, dash)
            save_t.click(save_txns, [t_df], [status, dash_mirror]).then(lambda: dashboard_md(), None, dash)
            save_b.click(save_bills, [b_df], [status, dash_mirror]).then(lambda: dashboard_md(), None, dash)
            save_i.click(save_invs, [i_df], [status, dash_mirror]).then(lambda: dashboard_md(), None, dash)
            reset_btn.click(reset_all, None,
                            [status, dash_mirror, f_name, f_income, f_savings, f_ef, f_cibil, f_cur,
                             t_df, b_df, i_df]).then(lambda: dashboard_md(), None, dash)
    return demo


if __name__ == "__main__":
    import os
    build().launch(server_name="0.0.0.0", server_port=int(os.environ.get("PORT", 7860)),
                   share=os.environ.get("GRADIO_SHARE", "0") == "1")
