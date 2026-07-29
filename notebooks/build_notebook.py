"""Generate the Kaggle notebook from src/*.py so the two never drift.

Run: python build_notebook.py  ->  writes multi_agent_cfo_kaggle.ipynb
Each source module becomes a %%writefile cell, then we load Gemma 4 12B and run
one full query through the orchestrator.
"""

import json
import os

ROOT = os.path.join(os.path.dirname(__file__), "..")
SRC = os.path.join(ROOT, "src")
WEB = os.path.join(ROOT, "web")
# Import-order matters: store+formatting before finance_engine; router/conversation
# before orchestrator; schemas before service/api.
MODULES = ["mock_data", "financial_store", "formatting", "finance_engine", "llm",
           "agents", "judge", "router", "conversation", "orchestrator", "schemas",
           "service", "api"]
WEB_FILES = ["index.html", "style.css", "app.js"]


def code(src):
    return {"cell_type": "code", "metadata": {}, "execution_count": None,
            "outputs": [], "source": src if isinstance(src, list) else [src]}


def md(src):
    return {"cell_type": "markdown", "metadata": {}, "source": [src]}


cells = []

cells.append(md(
    "# Multi-Agent Personal CFO — powered by Gemma 4 (12B)\n\n"
    "A finance department in software: an **Orchestrator** plans which specialist "
    "agents to consult, each agent runs **deterministic** financial math (no LLM "
    "arithmetic), and a **Judge** agent validates the result against hard rules "
    "(Reflection pattern). Gemma 4 does all reasoning, planning, and explanation.\n\n"
    "**Setup before running:** enable a GPU accelerator (T4 x2 or L4 x4), turn "
    "Internet ON, and accept the Gemma 4 license at "
    "kaggle.com/models/google/gemma-4."))

cells.append(md(
    "## 1. Dependencies (pinned + verified)\n"
    "Gemma 4 function calling needs `transformers>=5.5.0`. bitsandbytes must be a "
    "**clean `--no-cache-dir`** install or its CUDA backend loads only partially, "
    "which surfaces later as `module 'bitsandbytes' has no attribute 'functional'` "
    "during 4-bit quantization. We reinstall it cleanly and verify health up front."))
cells.append(code(
    "# Clean, reproducible install. Uninstall the stale bnb first so -U can't keep a partial build.\n"
    "!pip uninstall -y bitsandbytes -q 2>/dev/null\n"
    "!pip install -q -U \"transformers>=5.5.0\" \"accelerate>=1.0.0\"\n"
    "!pip install -q --no-cache-dir \"bitsandbytes==0.48.2\"\n"
    "# API layer: FastAPI + uvicorn serve the single-page web app in web/.\n"
    "!pip install -q \"fastapi>=0.115\" \"uvicorn>=0.30\" \"pydantic>=2.7\""))
cells.append(code(
    "# Verify versions + that bitsandbytes actually loaded its CUDA backend.\n"
    "import torch, transformers, accelerate\n"
    "import bitsandbytes as bnb\n"
    "print('transformers ', transformers.__version__)\n"
    "print('accelerate   ', accelerate.__version__)\n"
    "print('bitsandbytes ', bnb.__version__, '| functional?', hasattr(bnb, 'functional'),\n"
    "      '| nn?', hasattr(bnb, 'nn'))\n"
    "print('CUDA', torch.cuda.is_available(), '| GPUs', torch.cuda.device_count())\n"
    "for i in range(torch.cuda.device_count()):\n"
    "    p = torch.cuda.get_device_properties(i)\n"
    "    print(f'  GPU{i}: {p.name} {p.total_memory/1024**3:.1f}GiB')\n"
    "if not hasattr(bnb, 'functional'):\n"
    "    print('\\nWARNING: bitsandbytes CUDA backend NOT loaded. For 4-bit, do '\n"
    "          'Run > Restart & Clear Cell Outputs, then run all again. '\n"
    "          'Otherwise the model auto-loads in fp16 sharded across both T4s.')\n"
    "else:\n"
    "    print('\\nbitsandbytes healthy -> 4-bit available.')"))

cells.append(md("## 2. Project modules\nWritten to disk so the notebook is self-contained and reproducible."))
for mod in MODULES:
    with open(os.path.join(SRC, f"{mod}.py")) as f:
        body = f.read()
    cells.append(code([f"%%writefile {mod}.py\n"] + body.splitlines(keepends=True)))

cells.append(md(
    "### 2b. Web app (single-page UI)\n"
    "The premium SPA lives in `web/` and is served by FastAPI. Written to disk "
    "here so `api.py` (which mounts `web/`) can serve it -- no build step, no npm."))
cells.append(code("import os; os.makedirs('web', exist_ok=True)"))
for wf in WEB_FILES:
    with open(os.path.join(WEB, wf)) as f:
        body = f.read()
    cells.append(code([f"%%writefile web/{wf}\n"] + body.splitlines(keepends=True)))


cells.append(md(
    "## 3. Load Gemma 4 12B-IT\n"
    "Prefers a Kaggle-mounted model (no download, works offline); falls back to the "
    "Hugging Face hub. Tries 4-bit (needs healthy bitsandbytes); if that's "
    "unavailable it loads fp16 **sharded across both T4s** via an explicit "
    "max_memory map -- same `-it` checkpoint, never the base model."))
cells.append(code(
    "import os, glob\n"
    "# Discover ONLY the 12B instruction-tuned checkpoint. Never accept a base model.\n"
    "def _is_12b_it(path):\n"
    "    p = path.lower()\n"
    "    return 'gemma-4' in p and '12b' in p and 'it' in p.replace('gemma-4', '')\n"
    "mounts = [os.path.dirname(m) for m in glob.glob('/kaggle/input/**/config.json', recursive=True)\n"
    "          if _is_12b_it(m)]\n"
    "if mounts:\n"
    "    os.environ['GEMMA_MODEL'] = mounts[0]\n"
    "    print('Using mounted 12B-IT model:', mounts[0])\n"
    "else:\n"
    "    os.environ['GEMMA_MODEL'] = 'google/gemma-4-12B-it'\n"
    "    print('No mounted 12B-IT found. Using HF hub google/gemma-4-12B-it '\n"
    "          '(needs Internet ON + license accepted).')\n"
    "assert 'it' in os.environ['GEMMA_MODEL'].lower(), 'refusing a non-instruction-tuned model'"))
cells.append(code(
    "from llm import TransformersBackend\n"
    "# 4-bit fits a single T4. If you have L4/A100, set load_in_4bit=False, dtype='bfloat16'.\n"
    "backend = TransformersBackend(load_in_4bit=True, dtype='float16')\n"
    "backend._ensure_loaded()\n"
    "print('Model loaded.')"))

cells.append(md("## 4. Smoke test — does function calling work?"))
cells.append(code(
    "from agents import AGENT_TOOLS\n"
    "res = backend.generate(\n"
    "    [{'role':'user','content':'Can I afford an iPhone worth Rs.90,000? Check affordability and loan EMI.'}],\n"
    "    tools=AGENT_TOOLS, enable_thinking=True, max_new_tokens=256)\n"
    "print('PROSE:', res.text[:300])\n"
    "print('TOOL CALLS:', res.tool_calls)"))

cells.append(md(
    "## 5. Full multi-agent run\n"
    "Orchestrator → agents → Judge (reflection) → explainable answer, with the "
    "full trace the UI will render."))
cells.append(code(
    "from orchestrator import Orchestrator\n"
    "orch = Orchestrator(backend, use_judge=True, max_iterations=2)\n"
    "advice = orch.advise('Can I afford to buy an iPhone worth Rs.90,000 next month?')\n"
    "print('ANSWER:\\n', advice.answer)\n"
    "print('\\nCONFIDENCE:', advice.confidence, '| iterations:', advice.iterations)"))
cells.append(code(
    "import json\n"
    "print('AGENT TRACE:')\n"
    "for step in advice.trace:\n"
    "    print(' ', json.dumps(step)[:200])"))

cells.append(md(
    "## 6. Fraud path — a Gemma-native reasoning demo\n"
    "Note the split verdict: a correct 'do NOT pay' answer is `response_ok=True` "
    "while the transaction itself is `transaction_safe=False` (risk HIGH/CRITICAL)."))
cells.append(code(
    "bad = orch.advise('Is it safe to pay on apple-sale-90off.xyz for the iPhone?')\n"
    "print(bad.answer)\n"
    "v = bad.judge_verdict\n"
    "print(f\"\\nresponse_ok={v['response_ok']} | transaction_safe={v['transaction_safe']} \"\n"
    "      f\"| risk={v['risk_level']} | confidence={bad.confidence}\")\n"
    "print('advisories:', v['advisories'])"))

cells.append(md("## 7. Dashboard snapshot (deterministic, no LLM)"))
cells.append(code(
    "from orchestrator import dashboard_snapshot\n"
    "import json\n"
    "print(json.dumps(dashboard_snapshot(), indent=2, default=str))"))

cells.append(md(
    "## 8. Performance profile (real Gemma timings)\n"
    "Measures **generations per query** and **per-stage wall-clock** on this T4x2. "
    "Intent routing keeps simple questions cheap: FAST_DATA = 0 generations, a "
    "normal decision = 2 (planning + synthesis), a follow-up 'why?' = 1. Report the "
    "median `total` per intent from these runs in your writeup."))
cells.append(code(
    "import time, service, conversation\n"
    "from orchestrator import Orchestrator\n"
    "service.set_orchestrator(Orchestrator(backend, use_judge=True, max_iterations=2))\n"
    "orch = service.get_orchestrator()\n"
    "singles = ['What is my CIBIL score?', 'Can I afford a Rs.90,000 iPhone?',\n"
    "           'Is it safe to pay on apple-sale-90off.xyz?']\n"
    "for q in singles:\n"
    "    t0 = time.perf_counter(); adv = orch.advise(q); dt = time.perf_counter() - t0\n"
    "    print(f'{adv.intent:16s} gens={adv.gemma_calls} total={dt:5.2f}s stages={adv.timings}')"))
cells.append(code(
    "# Multi-turn: the follow-ups reuse prior findings (cheap) and resolve references.\n"
    "sid = conversation.new_session()\n"
    "for q in ['Can I afford a Rs.90,000 iPhone?', 'Why not?', 'What if it cost Rs.50,000?',\n"
    "          'What EMI would that be for 12 months?']:\n"
    "    t0 = time.perf_counter(); adv = orch.advise(q, session_id=sid); dt = time.perf_counter() - t0\n"
    "    print(f'[{adv.intent:16s}] gens={adv.gemma_calls} total={dt:5.2f}s :: {q}')\n"
    "    print('   ->', adv.answer[:120].replace(chr(10), ' '))"))

cells.append(md(
    "## 9. Launch the web app (FastAPI SPA) + public URL\n"
    "The single-page app has an **Overview** dashboard, **AI Advisor** (multi-turn "
    "chat with a live agent-trace + Judge panel), section views for Cash Flow / "
    "Bills / Loans / Investments / CIBIL / Fraud, and an **Edit financial data** "
    "drawer. Edits write to the store, so the engine and the next Gemma answer use "
    "the new values immediately -- no restart.\n\n"
    "FastAPI serves the SPA from `web/` and reuses the model loaded in Section 3 via "
    "`service.set_orchestrator` (**no second load**). A token-free **cloudflared** "
    "quick tunnel prints a public `…trycloudflare.com` URL to open and record for "
    "the demo video. (Requires Internet ON.)"))
cells.append(code(
    "# One-time: grab the cloudflared binary for a token-free public tunnel.\n"
    "import os\n"
    "if not os.path.exists('cloudflared'):\n"
    "    !wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O cloudflared\n"
    "    !chmod +x cloudflared\n"
    "print('cloudflared ready')"))
cells.append(code(
    "import threading, time, uvicorn, service\n"
    "from orchestrator import Orchestrator\n"
    "# Reuse the Gemma 4 model loaded above -- no second load.\n"
    "service.set_orchestrator(Orchestrator(backend, use_judge=True, max_iterations=2))\n"
    "import api  # imports AFTER web/ is on disk, so StaticFiles mounts the SPA\n"
    "def _serve():\n"
    "    uvicorn.run(api.app, host='127.0.0.1', port=8000, log_level='warning')\n"
    "threading.Thread(target=_serve, daemon=True).start()\n"
    "time.sleep(4)\n"
    "print('health:', service.health())"))
cells.append(code(
    "import subprocess, re\n"
    "# Open the quick tunnel and print the first trycloudflare.com URL it emits.\n"
    "proc = subprocess.Popen(\n"
    "    ['./cloudflared', 'tunnel', '--url', 'http://127.0.0.1:8000', '--no-autoupdate'],\n"
    "    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)\n"
    "public_url = None\n"
    "for line in proc.stdout:\n"
    "    m = re.search(r'https://[-a-z0-9]+\\.trycloudflare\\.com', line)\n"
    "    if m:\n"
    "        public_url = m.group(0)\n"
    "        break\n"
    "print('\\n>>> OPEN YOUR APP:', public_url)\n"
    "print('(keep this cell running -- the tunnel stays up while the process lives)')"))

nb = {"cells": cells,
      "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python",
                                  "name": "python3"},
                   "language_info": {"name": "python"}},
      "nbformat": 4, "nbformat_minor": 5}

out = os.path.join(os.path.dirname(__file__), "multi_agent_cfo_kaggle.ipynb")
with open(out, "w") as f:
    json.dump(nb, f, indent=1)
print("wrote", out, "with", len(cells), "cells")
