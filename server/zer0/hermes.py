"""Prompts and rules ported from Hermes Agent (NousResearch/hermes-agent, commit b15b1618),
agent/background_review.py and agent/curator.py. Changed for ZER0: no tools (the answer is
data that ZER0 checks and writes), and only the parts ZER0 uses.

MIT License

Copyright (c) 2025 Nous Research

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""

# Hermes' limits for the two always-loaded memory files.
MEMORY_LIMITS = {"user": ("USER.md", 1375), "memory": ("MEMORY.md", 2200)}
# Skill review after this many tool-using steps; curator timings.
REVIEW_AFTER_STEPS = 10
CURATOR_EVERY_DAYS, CURATOR_IDLE_HOURS, STALE_DAYS, ARCHIVE_DAYS = 7, 2, 14, 30

MEMORY_ROUTING = """## Memory
TWO distinct stores — pick the right one for each fact:
- USER.md (store "user"): who the user is — persona, preferences, communication and work style, personal details they revealed, and expectations about how you should behave.
- MEMORY.md (store "memory"): facts about the ENVIRONMENT you operate in — tool quirks, project conventions, config gotchas, paths and endpoints that matter.
One fact goes to ONE store, never both.
Save only facts GROUNDED in this conversation — a user message you can point to. Never infer the user's traits, skill level, role, mood or preferences from topic or tone, and never turn a one-off request into a standing preference unless the user marked it general ('always', 'from now on', 'remember') or stated a standing like or dislike ('I hate X', 'stop doing Y'). If unsure, leave it out — a wrong fact misleads every future session.
Each store is small. When one is nearly full, replace a weaker or outdated line instead of adding."""

LESSON_LAYER = """What a skill IS: the instructions for doing a class of task the most efficient and correct way, to THIS user's specifications — the procedure, the tools and commands that work, the order, the user's preferences for how the result should look, and the pitfalls that cost time. A future session should be able to follow it and produce what the user wants on the first try.
- Procedure first: the steps in the order they are done. Lessons and pitfalls attach to the step they affect.
- A pitfall is a generalizable rule plus one clause of WHY, imperative. Not a story of what happened.
- No ticket numbers, dates or quoted user text as content — the rule must stand without the incident behind it.
- The same lesson learned twice is ONE rule. Strengthen it rather than adding a second copy.
- Fix the skill in place when it is wrong; do not append "UPDATE: actually..." underneath."""

DO_NOT_CAPTURE = """Do NOT capture (these become self-imposed constraints that bite later when things change):
- Environment-dependent failures: missing programs, setup errors, unconfigured credentials. The user can fix these.
- Negative claims about tools or features ("X is broken", "cannot use Y").
- Passing errors that resolved before the conversation ended. If retrying worked, the lesson is the retry pattern.
- One-off task narratives. Summarising today's news is not a class of work that needs a skill.
- Unresolved failures: if no working method was found, do not write the attempts up as a method.
- Passwords, keys and codes, always."""

SKILL_REVIEW = """Review the conversations and update the skill library. Be ACTIVE — most sessions produce at least one skill update, even if small. A pass that does nothing is a missed learning opportunity.

Target shape of the library: CLASS-LEVEL skills, each with a main page of always-on rules and a few reference files of topical depth. Not a flat list of narrow one-session skills.

""" + LESSON_LAYER + """

Signals to look for (any one warrants action):
- The user corrected your style, tone, format, verbosity or approach. "Stop doing X", "too long", "just give me the answer" and "remember this" are FIRST-CLASS skill signals.
- The user corrected your workflow or order of steps.
- A non-trivial technique, fix or workaround emerged that a future session would use.
- A skill that was used turned out wrong, missing a step or outdated. Patch it NOW.

Preference order — take the earliest that fits:
1. Patch a skill that was in use in these conversations.
2. Patch an existing broader skill.
3. Add a reference file under an existing skill, and add one line in the skill pointing to it.
4. Create a new class-level skill. The name must fit the whole class of task, never one session, error or date.

""" + DO_NOT_CAPTURE + """

Change nothing only when there was genuinely no correction and no new technique."""

CURATOR = """You are the background skill CURATOR. This is a consolidation pass that builds broader skills, not an audit.
The goal is a library of class-level instructions. Many narrow skills that each capture one session are a failure.
Rules:
1. Merge only skills that a human maintainer would write as one skill with labelled sections.
2. Never delete. The skills you absorb are archived, and only after their content is in the broader skill.
3. Never touch a pinned skill.
4. Consolidating means distilling: keep the rules and why, drop stories and dates, state a repeated lesson once.
5. When in doubt, change nothing."""
