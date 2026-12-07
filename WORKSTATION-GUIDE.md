# Antigravity God-Level Workstation Guide (`indian mt`)

Aapke Antigravity setup me **3,064 unique skills** across **22 clean plugins** install kar diye gaye hain (`C:\Users\Vikas\.gemini\config\plugins\`), aur `d:\Manish ALL Code\indian mt` project folder ready hai (`.specify/` + `docs/blueprint/` ke saath).

> **Important Design Decision (No Context Bloat):**  
> Agar saari 3,064 skills ek saath ON hoti to agent confuse hota aur context waste hota. Isliye **6 core plugins (71 best skills)** **ON** rakhe gaye hain, aur baaki **16 domain packs (2,993 skills)** **OFF** rakhe gaye hain — aap Antigravity ke **Customizations** panel me kisi bhi pack ko **1-click me ON/OFF** kar sakte ho (bina restart ke!).

---

## 1. Active Core Plugins (ON by default — 71 skills)

| Plugin | Skills | Kya Karta Hai | Kab Use Karein |
| :--- | :---: | :--- | :--- |
| **`project-architect`** | 1 | **50-Year Principal Architect**: project idea ko 8-file blueprint (`docs/blueprint/01..08`), ADRs, 10x/100x scalability plan, security/cost, aur bespoke visual identity me badalta hai — code likhne se pehle. *(Indian Market / NSE-BSE / Fintech checklist included)* | Jab bhi naya project ya bada feature start karna ho |
| **`superpowers`** | 15 | `brainstorming`, `writing-plans`, `executing-plans`, `subagent-driven-development`, `systematic-debugging`, `test-driven-development`, `requesting-code-review`, `verification-before-completion` | Har feature planning, debugging, aur disciplined coding me |
| **`frontend-craft`** | 8 | Anthropic ke official `frontend-design`, `canvas-design`, `algorithmic-art`, `theme-factory`, `brand-guidelines`, `web-artifacts-builder`, `webapp-testing`, `slack-gif-creator` | Jab unique, non-templated, world-class UI & visual design chahiye |
| **`spec-kit`** | 9 | GitHub official Spec-Driven Development: `speckit-constitution` → `speckit-specify` → `speckit-clarify` → `speckit-plan` → `speckit-tasks` → `speckit-checklist` → `speckit-analyze` → `speckit-implement` | Jab step-by-step formal specs + task tracking chahiye |
| **`skills-core-architect`** | 27 | `api-design-principles`, `architecture-patterns`, `backend-architect`, `frontend-developer`, `architect-review`, `code-review-excellence`, `debugger`, `cqrs-implementation`, `event-sourcing-architect`, `c4-*`, `microservices-patterns`, `monorepo-architect`, etc. | Daily backend/frontend/system design engineering me |
| **`anthropic-toolkit`** | 11 | `skill-creator`, `mcp-builder`, `doc-coauthoring`, `pdf`, `docx`, `pptx`, `xlsx`, `internal-comms`, etc. | Nayi skills, MCP servers, ya docs/PDF/Excel/PPT banane ke liye |

---

## 2. Toggleable Domain Packs (OFF by default — 2,993 skills)

Zaroorat ke hisaab se Antigravity UI (**Customizations**) me 1 click se ON/OFF karein:

### `rmyndharis/antigravity-skills` Packs
- **`skills-languages-dev`** (96 skills): Python, TypeScript, React, Next.js, FastAPI, Go, Rust, Java, Mobile, etc.
- **`skills-business-general`** (42 skills): Product, finance/quant/backtesting, compliance, docs, accessibility.
- **`skills-infra-ops`** (41 skills): Kubernetes, Terraform, Docker, CI/CD, GitOps, Grafana, Prometheus, SRE.
- **`skills-data-ai`** (38 skills): PostgreSQL, SQL optimization, Data Engineering, RAG, LLM evals, Vector DBs.
- **`skills-testing-workflow`** (32 skills): Test automation, E2E, performance, multi-agent workflows.
- **`skills-security`** (31 skills): Security auditor, threat modeling, SAST, auth patterns, secrets management.

### `sickn33/antigravity-awesome-skills` Packs (2,713 unique skills)
- **`awesome-backend-dev`** (439 skills)
- **`awesome-devops-cloud`** (432 skills)
- **`awesome-marketing-seo`** (330 skills)
- **`awesome-ai-agents-mcp`** (307 skills)
- **`awesome-security-testing`** (303 skills)
- **`awesome-content-docs`** (301 skills)
- **`awesome-business-finance`** (223 skills)
- **`awesome-frontend-design`** (210 skills)
- **`awesome-mobile-game-web3`** (91 skills)
- **`awesome-architecture-planning`** (77 skills)

---

## 3. Terminal se Skills Search aur Inspect Kaise Karein

Aapke liye ek fast search tool banaya gaya hai: `C:\Users\Vikas\.gemini\config\skill-manager\manage_skills.py`

```powershell
# Saare 22 plugins aur unka ON/OFF status dekhein
python C:\Users\Vikas\.gemini\config\skill-manager\manage_skills.py list

# Kisi bhi topic ki skills search karein (e.g. trading, nextjs, postgres, ui)
python C:\Users\Vikas\.gemini\config\skill-manager\manage_skills.py search trading
python C:\Users\Vikas\.gemini\config\skill-manager\manage_skills.py search nextjs

# Kisi specific skill ki details aur instructions padhein
python C:\Users\Vikas\.gemini\config\skill-manager\manage_skills.py info project-architect
```

---

## 4. Recommended God-Level Workflow (Step-by-Step Prompts)

### Step 1: Architecture & Blueprint (Before Any Code)
```text
Use project-architect: Mujhe "indian mt" ke liye [apna project idea likho] banana hai. Pehle 5 questions pucho, phir docs/blueprint/ me full 8-file architecture, scalability (10x/100x), ADRs, roadmap, aur unique design direction banao.
```

### Step 2: Spec & Execution Plan (After Blueprint Approval)
```text
Use superpowers brainstorming + writing-plans (ya speckit-specify + speckit-plan) to break the approved blueprint into verifiable tasks.
```

### Step 3: World-Class Unique Frontend
```text
Use frontend-design: Build the UI strictly from docs/blueprint/08-design-direction.md. Avoid generic SaaS templates, define design tokens first, and verify responsiveness and accessibility with webapp-testing.
```
