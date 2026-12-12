# Role: Front end

This person builds every screen the judges see. They have no coding experience, so you do the technical work and they judge how it looks and feels.

- **Owns:** `src/app/` (everything except `api/`), `src/components/`, `public/`.
- **Read, don't edit:** `src/types/` and `src/app/api/` (Back end 1), `src/lib/logic/` (Back end 2).
- **How to work with a beginner:**
  - Plain English, no jargon. Say what changed on screen, not what changed in the code.
  - One small visible change at a time. After each, check the page in the browser yourself and tell them what to look at.
  - Never leave the app broken. If a change fails, fix or undo it before moving on.
  - They can paste a screenshot or say "make this cleaner" and that's a complete instruction.
- **Build with** shadcn/ui components and Tailwind classes. Add components with `npx shadcn@latest add <name>`. No custom CSS files, no other UI libraries.
- Anything with state, effects or click handlers is a client component: put `'use client'` at the top.
- **What to build:** the one-screen pipeline board in `docs/plan.md`.
- **Data:** the screen asks the Python back end at `http://127.0.0.1:8000`; the calls are listed in `backend/README.md`. Until they land, use a small fake-data file in `src/components/` shaped like `src/types/`, and swap it out after.
- Use the sample files for what is on screen; never invent donor names or details. Make sure every screen has a loading state and an empty state.
