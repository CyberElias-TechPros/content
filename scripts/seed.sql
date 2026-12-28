-- scripts/seed.sql
-- Idempotent demo seed: launch communities, courses, studio workflows, missions, resources.
-- Safe to re-run (INSERT OR IGNORE with stable ids).
-- Run: wrangler d1 execute createsphere-db --local --file=../scripts/seed.sql

PRAGMA foreign_keys = ON;

-- System author account (cannot log in: random unusable password hash).
INSERT OR IGNORE INTO users (
  id, email, email_normalized, username, username_normalized, password_hash, password_salt,
  password_iterations, email_verified_at, account_status, role, locale, timezone, created_at, updated_at)
VALUES (
  'usr_system', 'team@createsphere.local', 'team@createsphere.local', 'createsphere', 'createsphere',
  'x', 'x', 210000, strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'active', 'admin', 'en', 'UTC',
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO profiles (user_id, display_name, bio) VALUES
  ('usr_system', 'CreateSphere Team', 'The official CreateSphere account. We build the tools, you build the community.');

INSERT OR IGNORE INTO user_progress (user_id) VALUES ('usr_system');
INSERT OR IGNORE INTO coin_balances (user_id) VALUES ('usr_system');
INSERT OR IGNORE INTO reputation_scores (user_id, score, trust_tier) VALUES ('usr_system', 1000, 'steward');
INSERT OR IGNORE INTO credit_balances (user_id) VALUES ('usr_system');

-- ---------- Launch communities (approved, public, seeded content) ----------
INSERT OR IGNORE INTO communities
  (id, owner_id, name, slug, description, category_id, visibility, join_policy, status, member_count, post_count, created_at, updated_at)
VALUES
  ('com_aicreators', 'usr_system', 'AI Creators', 'ai-creators',
   'Practical AI creation: prompts, images, video, voice and automation workflows that actually ship.',
   'cat_ai', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('com_video', 'usr_system', 'Video Creators', 'video-creators',
   'Scripting, filming, editing and publishing. Share your process, not just your output.',
   'cat_video', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('com_designers', 'usr_system', 'Designers', 'designers',
   'Graphic design, branding, typography and visual systems. Critique welcome, kindness required.',
   'cat_design', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('com_entrepreneurs', 'usr_system', 'Digital Entrepreneurs', 'digital-entrepreneurs',
   'Building products and audiences online. Marketing, pricing, ops and honest lessons from failure.',
   'cat_business', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('com_growth', 'usr_system', 'Personal Growth', 'personal-growth',
   'Habits, focus, learning systems and accountability. Small daily moves, compounded.',
   'cat_growth', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('com_gaming', 'usr_system', 'Gaming & Puzzles', 'gaming',
   'Daily puzzles, challenges and leaderboards. Come for the score, stay for the people.',
   'cat_gaming', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('com_knowledge', 'usr_system', 'Knowledge Exchange', 'knowledge-exchange',
   'Ask anything, answer what you know. Accepted answers earn reputation — authority you cannot buy.',
   'cat_learning', 'public', 'open', 'approved', 0, 0,
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO community_moderation_settings
  (community_id, require_post_approval, require_member_approval, profanity_filter, updated_at)
SELECT id, 0, 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM communities WHERE id LIKE 'com_%';

INSERT OR IGNORE INTO community_members (community_id, user_id, role, status)
SELECT id, 'usr_system', 'owner', 'active' FROM communities WHERE id LIKE 'com_%';

-- Welcome posts so the feed is never empty on first load.
INSERT OR IGNORE INTO posts (id, author_id, community_id, post_type, title, body, status, created_at, updated_at)
VALUES
  ('post_welcome_ai', 'usr_system', 'com_aicreators', 'announcement', 'Start here: how to get help fast',
   'Welcome to AI Creators.

Three things that make this community useful:

1. **Ask a specific question.** "How do I keep a character consistent across 20 images?" beats "any AI tips?"
2. **Show your attempt.** Screenshots, prompts, settings. Context is what makes answers land.
3. **Accept the answer that solved it.** It credits the person who helped and makes the thread findable.

New here? Open Creator Studio → *AI Image Prompt Builder* and work through the guided steps. It takes about 12 minutes and you will end up with a reusable prompt structure.',
   'published', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('post_welcome_knowledge', 'usr_system', 'com_knowledge', 'text', 'How this board works',
   'This board is built around one idea: **the person who answers gets the credit**.

- Ask a question as a **Question** post.
- Answers are ranked by acceptance, then by community reactions.
- Accepted answers earn the author reputation. Reputation is never purchasable — that is the point.

Please search before posting. If your question was already answered, add a reply with what you tried instead.',
   'published', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('post_welcome_game', 'usr_system', 'com_gaming', 'text', 'Daily word search is live',
   'A new puzzle drops every day. Three attempts, one leaderboard.

The puzzle runs entirely in your browser, so it works offline and starts instantly. Post your best time below — screenshots of your final board welcome.',
   'published', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

UPDATE communities SET post_count = 1 WHERE id IN ('com_aicreators','com_knowledge','com_gaming');

-- ---------- Learning Academy: 3 courses with real lessons ----------
INSERT OR IGNORE INTO courses
  (id, author_id, title, slug, description, long_description, category_id, difficulty, estimated_minutes, position, status)
VALUES
  ('crs_ai_found', 'usr_system', 'AI Foundations in 90 Minutes', 'ai-foundations',
   'What generative AI actually does, where it breaks, and how to use it without wasting your day.',
   'Most AI courses teach you to type prompts. This one teaches you to think about the machine.

You will learn how models turn text into predictions, why they hallucinate with total confidence, and the three-question test that tells you whether a task is even worth automating. By the end you will have a personal working loop you can reuse for any tool.',
   'cat_ai', 'beginner', 90, 1, 'published'),
  ('crs_content_engine', 'usr_system', 'Build a Content Engine That Survives Week Three', 'content-engine',
   'A repeatable system for planning, producing and publishing content without burning out.',
   'Everyone can post for two weeks. The people who win are still posting in month six.

This course builds the boring infrastructure that makes consistency possible: an idea bank, a batching rhythm, a repurposing map, and a hard rule about what you will *not* do.',
   'cat_business', 'intermediate', 120, 2, 'published'),
  ('crs_design_basics', 'usr_system', 'Design Fundamentals for Non-Designers', 'design-fundamentals',
   'Spacing, contrast, hierarchy and colour — the four decisions that make work look intentional.',
   'You do not need to be a designer to stop making design mistakes. You need four rules and the discipline to apply them.

This course is deliberately short on theory and long on practice. Each lesson ends with a two-minute fix you can apply to a real project today.',
   'cat_design', 'beginner', 75, 3, 'published');

INSERT OR IGNORE INTO lessons (id, course_id, title, summary, content_type, body, position, estimated_minutes, xp_reward, status) VALUES
  ('lsn_ai_1', 'crs_ai_found', 'What a model is actually doing', 'Prediction, not understanding.', 'text',
   '# What a model is actually doing

A language model predicts the next token given everything before it. That is the whole trick.

## Why that matters
Because it predicts *plausible* continuations, it will produce confident, fluent, wrong answers. It has no internal truth check — fluency and accuracy are independent properties.

## The three-question test
Before automating a task, ask:

1. **Can I describe a correct answer?** If you cannot define "good", you cannot evaluate output.
2. **Is being wrong survivable?** Draft ideas: yes. Legal filings: no.
3. **Is the input repetitive?** If every instance is genuinely different, automation buys you little.

## Practice
Pick one task you do weekly. Run it through the three-question test and write down the result. That written answer is your first Studio project input.',
   1, 12, 25, 'published'),
  ('lsn_ai_2', 'crs_ai_found', 'Prompt structure that survives contact with reality', 'Context, task, constraints, format.', 'text',
   '# Prompt structure

Four parts, in order:

- **Context** — who you are, who it is for, what already exists.
- **Task** — one job. One.
- **Constraints** — length, tone, what to avoid, what must be true.
- **Format** — the shape of the output you can actually use.

## Why order matters
Models weight recent tokens heavily. Put constraints and format last so they are freshest.

## The failure mode nobody mentions
Vague context produces generic output. Generic output feels like the model is bad. Usually the input was.

## Practice
Take a prompt you already use. Rewrite it with all four parts labelled. Compare both outputs side by side and note the difference in one sentence.',
   2, 14, 25, 'published'),
  ('lsn_ai_3', 'crs_ai_found', 'Building your working loop', 'Tool-agnostic, reusable, honest about limits.', 'text',
   '# Your working loop

1. **Frame** — write the outcome in one sentence.
2. **Draft** — generate, do not polish.
3. **Attack** — find the weakest claim in the output.
4. **Fix** — ground it in something you actually know.
5. **Ship** — publish at 80%, improve from feedback.

## The discipline
Never let the model see your final text before you have an opinion. Form the opinion first; use the model to stress-test it, not to have it.

## Practice
Run one real task through all five steps. Time each step. Most people discover step 3 is where the value is.',
   3, 16, 25, 'published'),

  ('lsn_ce_1', 'crs_content_engine', 'The idea bank', 'Capture beats generate.', 'text',
   '# The idea bank

You do not have an idea problem. You have a capture problem.

## The system
One file. Three columns: *seed*, *angle*, *status*. Every time something annoys you, teaches you, or surprises you, add a seed. Do not judge it. Judging at capture time kills capture.

## The weekly pass
Once a week, take 20 minutes and promote 3 seeds into angles. An angle is a specific claim: not "AI tools" but "AI tools are worse at X than you think."

## Practice
Add 10 seeds right now. No filtering. Then promote three.',
   1, 12, 25, 'published'),
  ('lsn_ce_2', 'crs_content_engine', 'The batching rhythm', 'Two hours, one week of output.', 'text',
   '# Batching

Context switching is the real cost of content. Writing one post a day means paying the startup cost five times.

## The rhythm
- **Monday, 90 minutes**: draft everything for the week.
- **Wednesday, 30 minutes**: edit and schedule.
- **Friday, 15 minutes**: read replies, capture next week''s seeds.

## Hard rule
Never publish on the same day you draft. Distance is the cheapest editor you will ever get.

## Practice
Block the three sessions in your calendar for next week before you close this lesson.',
   2, 14, 25, 'published'),
  ('lsn_ce_3', 'crs_content_engine', 'The repurposing map', 'One idea, five formats.', 'text',
   '# Repurposing

One strong idea should appear in five places before you generate a second idea.

## The map
Long post → short post → carousel → video script → community question.

Each step narrows the idea and increases the entry point. The question is not derivative, it is the invitation: it turns readers into participants.

## Practice
Take your best-performing post and map it through all five formats. Note which one you would never have written from scratch.',
   3, 12, 25, 'published'),

  ('lsn_db_1', 'crs_design_basics', 'Spacing is the whole game', 'Whitespace creates hierarchy for free.', 'text',
   '# Spacing

Before fonts, before colour: spacing.

## The rule
Use one spacing unit (say 8px) and only multiples of it. 8, 16, 24, 32. Nothing else.

## Why it works
When every gap is a multiple of one number, the layout *feels* deliberate even when it is simple. When gaps are 7, 13, 19, it feels accidental — and people cannot tell you why.

## Two-minute fix
Open your last design. Multiply every spacing value by 1.5. Look again.',
   1, 10, 25, 'published'),
  ('lsn_db_2', 'crs_design_basics', 'Contrast and hierarchy', 'If everything is loud, nothing is.', 'text',
   '# Contrast

Hierarchy is the ranking of importance on a page. You create it with size, weight, and colour — and you protect it by *not* using those tools everywhere.

## The three-level rule
Every screen has at most: one primary (largest), one secondary, and body. If you have four competing headings, you have none.

## Two-minute fix
Squint at your design. Whatever is still readable when blurred is your real hierarchy. If it does not match your intent, change sizes, not colours.',
   2, 11, 25, 'published'),
  ('lsn_db_3', 'crs_design_basics', 'Colour without a theory degree', 'One accent, one neutral ramp.', 'text',
   '# Colour

Most amateur designs fail because there are too many colours, not because the colours are wrong.

## The safe system
- One neutral ramp (5 shades of grey)
- One accent colour, used for exactly one job (usually: the primary action)
- Semantic colours only for status: red, green, amber

## Two-minute fix
Count the colours in your design. If it is more than seven, remove until it is not.',
   3, 10, 25, 'published');

-- ---------- Creator Studio: guided workflows (no AI generation) ----------
INSERT OR IGNORE INTO workflow_definitions
  (id, title, slug, description, category, output_type, access_level, estimated_minutes, position, status)
VALUES
  ('wf_content_idea', 'Content Idea Workshop', 'content-idea-workshop',
   'Turn a vague interest into 7 concrete content ideas with angles you can defend.',
   'Content', 'idea', 'free', 15, 1, 'published'),
  ('wf_script', 'Video Script Builder', 'video-script-builder',
   'Structure a 6-minute video that holds attention: hook, promise, proof, payoff.',
   'Video', 'script', 'free', 25, 2, 'published'),
  ('wf_image_prompt', 'AI Image Prompt Builder', 'ai-image-prompt-builder',
   'Build a reusable prompt structure for consistent AI images — subject, style, constraints, negatives.',
   'AI', 'design_brief', 'free', 12, 3, 'published'),
  ('wf_brand', 'Brand Voice Foundations', 'brand-voice-foundations',
   'Define how your brand sounds so every post is recognisable within one sentence.',
   'Business', 'design_brief', 'free', 20, 4, 'published'),
  ('wf_content_plan', '30-Day Content Plan', 'thirty-day-content-plan',
   'Produce a realistic month of content mapped to formats and effort levels.',
   'Content', 'content_plan', 'free', 30, 5, 'published');

INSERT OR IGNORE INTO workflow_steps (id, workflow_id, step_key, title, instructions, prompt_template, input_fields, output_field, position, xp_reward) VALUES
  ('wfs_idea_1', 'wf_content_idea', 'topic', 'Choose your topic',
   'Pick something you genuinely know more about than most people in your community. Specific beats broad.',
   NULL,
   '[{"key":"topic","label":"Your topic","type":"text","placeholder":"e.g. budgeting for freelance designers","required":true},{"key":"audience","label":"Who it is for","type":"text","placeholder":"e.g. designers in their first year freelancing","required":true}]',
   'topic', 1, 5),
  ('wfs_idea_2', 'wf_content_idea', 'pains', 'List five real frustrations',
   'Write five things your audience actually struggles with. Not what they should struggle with — what they complain about.',
   'I am writing for {audience} about {topic}. List 10 specific frustrations they commonly express, phrased in their own words.',
   '[{"key":"pains","label":"Frustrations (one per line)","type":"textarea","required":true}]',
   'pains', 2, 5),
  ('wfs_idea_3', 'wf_content_idea', 'angles', 'Turn frustrations into angles',
   'For each frustration, write a claim that would make someone stop scrolling. A claim is specific and arguable.',
   'For each frustration below, write one content angle that takes a clear position. Format: claim + who it helps.\n\n{pains}',
   '[{"key":"angles","label":"Your angles","type":"textarea","required":true}]',
   'angles', 3, 5),
  ('wfs_idea_4', 'wf_content_idea', 'shortlist', 'Shortlist seven ideas',
   'Pick the seven you would actually enjoy making. Motivation is a production constraint, not a luxury.',
   NULL,
   '[{"key":"shortlist","label":"Seven ideas","type":"textarea","required":true}]',
   'shortlist', 4, 5),

  ('wfs_script_1', 'wf_script', 'topic', 'What is the video about?',
   'State the promise in one sentence: by the end, the viewer will be able to do X.',
   NULL,
   '[{"key":"promise","label":"Viewer promise","type":"text","placeholder":"By the end you will be able to...","required":true},{"key":"length","label":"Target length (minutes)","type":"select","options":["3","6","10","15"],"required":true}]',
   'promise', 1, 5),
  ('wfs_script_2', 'wf_script', 'hook', 'Write the hook',
   'First 8 seconds decide everything. Open with the problem in the viewer''s words, not your introduction.',
   'Write 3 hook options for a {length}-minute video that promises: {promise}. Each hook must name the problem in the first sentence.',
   '[{"key":"hooks","label":"Three hook options","type":"textarea","required":true}]',
   'hook', 2, 5),
  ('wfs_script_3', 'wf_script', 'structure', 'Build the structure',
   'Hook → promise → proof (3 points) → payoff → single call to action. Nothing else.',
   NULL,
   '[{"key":"point1","label":"Proof point 1","type":"text","required":true},{"key":"point2","label":"Proof point 2","type":"text","required":true},{"key":"point3","label":"Proof point 3","type":"text","required":true},{"key":"cta","label":"One call to action","type":"text","required":true}]',
   'structure', 3, 5),
  ('wfs_script_4', 'wf_script', 'readthrough', 'Read it aloud and cut 20%',
   'Read your script out loud. Cut every sentence you stumbled on. Target 20% reduction.',
   NULL,
   '[{"key":"cuts","label":"What you cut","type":"textarea","required":false}]',
   'readthrough', 4, 5),

  ('wfs_prompt_1', 'wf_image_prompt', 'subject', 'Define the subject precisely',
   'Subject, setting, framing. The more specific the subject, the less the model invents.',
   NULL,
   '[{"key":"subject","label":"Subject","type":"text","placeholder":"e.g. a ceramic studio at sunrise","required":true},{"key":"framing","label":"Framing","type":"select","options":["close-up","medium","wide","aerial"],"required":true}]',
   'subject', 1, 5),
  ('wfs_prompt_2', 'wf_image_prompt', 'style', 'Lock the style',
   'Name 2-3 style references concretely. "Cinematic" is not a style; "Kodak Portra, soft window light, shallow depth" is.',
   NULL,
   '[{"key":"style","label":"Style references","type":"textarea","required":true},{"key":"palette","label":"Colour palette","type":"text","required":false}]',
   'style', 2, 5),
  ('wfs_prompt_3', 'wf_image_prompt', 'negatives', 'Write your negatives',
   'List what must NOT appear. Most consistency problems are unstated negatives.',
   NULL,
   '[{"key":"negatives","label":"Avoid","type":"textarea","required":true}]',
   'negatives', 3, 5),
  ('wfs_prompt_4', 'wf_image_prompt', 'assemble', 'Assemble the reusable prompt',
   'Combine the four blocks into one template you can reuse with new subjects.',
   'Assemble the following into a single reusable image prompt template with clearly labelled slots: subject={subject}, framing={framing}, style={style}, avoid={negatives}',
   '[{"key":"template","label":"Final template","type":"textarea","required":true}]',
   'assemble', 4, 5),

  ('wfs_brand_1', 'wf_brand', 'position', 'What do you stand for?',
   'One sentence. If it could describe any account in your niche, rewrite it.',
   NULL,
   '[{"key":"position","label":"Positioning statement","type":"textarea","required":true}]',
   'position', 1, 5),
  ('wfs_brand_2', 'wf_brand', 'voice', 'Define your voice',
   'Three adjectives and three things you would never say. The negatives do more work than the positives.',
   NULL,
   '[{"key":"adjectives","label":"Three adjectives","type":"text","required":true},{"key":"never","label":"Never say","type":"textarea","required":true}]',
   'voice', 2, 5),
  ('wfs_brand_3', 'wf_brand', 'test', 'Run the one-sentence test',
   'Write a sentence in your voice, then a sentence in a competitor''s voice. If they are interchangeable, your voice is not defined yet.',
   NULL,
   '[{"key":"yours","label":"Your sentence","type":"text","required":true},{"key":"theirs","label":"Their sentence","type":"text","required":true}]',
   'test', 3, 5),

  ('wfs_plan_1', 'wf_content_plan', 'capacity', 'Be honest about capacity',
   'How many posts can you actually make per week for a month? Halve your first answer.',
   NULL,
   '[{"key":"perWeek","label":"Posts per week","type":"select","options":["2","3","5","7"],"required":true},{"key":"hours","label":"Hours available weekly","type":"text","required":true}]',
   'capacity', 1, 5),
  ('wfs_plan_2', 'wf_content_plan', 'pillars', 'Choose three pillars',
   'Three recurring themes. Every post sits under one. Four is too many.',
   NULL,
   '[{"key":"pillars","label":"Your three pillars","type":"textarea","required":true}]',
   'pillars', 2, 5),
  ('wfs_plan_3', 'wf_content_plan', 'calendar', 'Map the month',
   'Assign a pillar and format to each slot. Leave two slots empty for reactive posts.',
   NULL,
   '[{"key":"calendar","label":"Month map","type":"textarea","required":true}]',
   'calendar', 3, 5),
  ('wfs_plan_4', 'wf_content_plan', 'review', 'Set your review ritual',
   'A 15-minute weekly review: what worked, what to drop, what to repeat.',
   NULL,
   '[{"key":"ritual","label":"Your review day and time","type":"text","required":true}]',
   'review', 4, 5);

-- ---------- Resource Library ----------
INSERT OR IGNORE INTO resources (id, author_id, title, slug, description, body, resource_type, category_id, licence, status, created_at, updated_at) VALUES
  ('res_hook_lib', 'usr_system', '40 Video Hooks That Do Not Feel Like Clickbait', '40-video-hooks',
   'A working library of opening lines organised by intent: curiosity, contrast, confession, stakes.',
   '# 40 Video Hooks

## Curiosity
1. Nobody talks about the second half of this problem.
2. I was wrong about this for three years.

## Contrast
3. Everyone optimises for speed. The winners optimise for restarts.

## Confession
4. I spent $4,000 learning this so you can skip it.

*(Add your own as you find them — this resource is versioned.)*',
   'template', 'cat_video', 'cc_by', 'published',
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('res_prompt_patterns', 'usr_system', 'Prompt Patterns Reference', 'prompt-patterns',
   'Six reusable prompt structures with when to use each and when they fail.',
   '# Prompt Patterns

| Pattern | Use when | Fails when |
|---|---|---|
| Role + task | Output tone is wrong | Task is genuinely ambiguous |
| Few-shot | Output format matters | Examples are inconsistent |
| Chain of thought | Reasoning is multi-step | Task is trivial (adds noise) |
| Constraint stack | Output is too long/vague | Constraints contradict |
| Critique loop | First draft is close | Every draft is far off |
| Decompose | Task is too big for one prompt | Steps depend on each other |',
   'prompt', 'cat_ai', 'cc_by', 'published',
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('res_spacing', 'usr_system', 'The 8px Spacing Cheat Sheet', 'spacing-cheatsheet',
   'One rule, six values, and a two-minute audit you can run on any layout.',
   '# 8px Spacing

Values: 4, 8, 16, 24, 32, 48, 64.

## Audit
1. List every margin and padding in your design.
2. Round each to the nearest value above.
3. Look again.

It will feel more expensive. It cost you nothing.',
   'checklist', 'cat_design', 'cc_by', 'published',
   strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO resource_tags (resource_id, tag) VALUES
  ('res_hook_lib','video'), ('res_hook_lib','hooks'), ('res_hook_lib','scripting'),
  ('res_prompt_patterns','ai'), ('res_prompt_patterns','prompts'), ('res_prompt_patterns','reference'),
  ('res_spacing','design'), ('res_spacing','layout'), ('res_spacing','spacing');

-- ---------- Missions (daily + weekly engagement loop) ----------
-- Windows are relative to seed time; a scheduled job refreshes them in production.
INSERT OR IGNORE INTO missions (id, key, title, description, mission_type, action_type, target_count, reward_xp, reward_coins, starts_at, ends_at, status) VALUES
  ('msn_daily_lesson', 'daily_lesson', 'Finish one lesson', 'Complete any lesson in the Learning Academy.', 'daily', 'complete_lesson', 1, 20, 5,
   strftime('%Y-%m-%dT00:00:00Z','now'), strftime('%Y-%m-%dT23:59:59Z','now'), 'active'),
  ('msn_daily_help', 'daily_help', 'Help someone', 'Reply to a question in any community.', 'daily', 'comment', 1, 10, 3,
   strftime('%Y-%m-%dT00:00:00Z','now'), strftime('%Y-%m-%dT23:59:59Z','now'), 'active'),
  ('msn_daily_game', 'daily_game', 'Play the daily puzzle', 'Complete today''s word search.', 'daily', 'play_game', 1, 15, 5,
   strftime('%Y-%m-%dT00:00:00Z','now'), strftime('%Y-%m-%dT23:59:59Z','now'), 'active'),
  ('msn_weekly_project', 'weekly_project', 'Ship a Studio project', 'Complete any Creator Studio workflow this week.', 'weekly', 'create_project', 1, 50, 25,
   strftime('%Y-%m-%dT00:00:00Z','now'), strftime('%Y-%m-%dT23:59:59Z','now','+6 days'), 'active'),
  ('msn_weekly_post', 'weekly_post', 'Publish three posts', 'Share three posts or showcases with your communities.', 'weekly', 'publish_post', 3, 40, 20,
   strftime('%Y-%m-%dT00:00:00Z','now'), strftime('%Y-%m-%dT23:59:59Z','now','+6 days'), 'active');
