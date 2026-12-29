/**
 * Safe Bio Writer prompts (owner request 2026-12-20). Built from the research reports: research first with sources,
 * a WRITE / SHORT / SKIP verdict, titles that promise only confirmed facts, an article written only from the checked
 * fact sheet (no keyword counts, no word count, no forced FAQ or table), and a fact check in a new chat.
 * Owners can edit them in Prompt Manager; the app's code still applies the safety rules to every answer.
 */

/** The same standing rules in every prompt (report: “Rules to put in every prompt”). */
const STANDING_RULES = `STANDING RULES
1. Accuracy beats length. Never invent a fact, name, relative, date, age, place, job, quote, number, source or URL.
2. If no reliable source supports a fact, leave it out (in research: list it under "not_documented"). Never estimate. Never fill a gap because it "seems likely".
3. Every fact about a person needs a source you actually opened: outlet + date + URL. Search snippets, AI answers and "wiki / bio / age / height / net worth" sites are NOT sources. Many sites repeating one claim count as ONE source.
4. Never decide that two people are related because of a shared surname, autocomplete, a fan account or a comment.
5. Children (under 18): no coverage of their own. Private adults: no address, workplace, phone, private social accounts, health, sexuality, religion, pregnancy, custody, addiction or crime details unless the person made it public themselves AND it is central to why they are known.
6. No net worth, salary, height, weight or zodiac sign for anyone who is not a public figure in their own right — and for public figures only with a named source.
7. Ages: write "born in [year]" or "[age] as of [month year]", only from a sourced birth date. If only the year is known, give only the year.
8. When sources disagree, show both versions and say which source says what. Do not pick.
9. Attribute like a magazine: "she told [outlet] in [year]", "he wrote in his [year] memoir", "according to an obituary in [outlet]".
10. No keyword counts. Use the person's name where a reader would expect it.
11. Write directly in the target language. Do not translate another article.
12. Never mention yourself, your research process or these rules in the article.`;

export const SAFE_RESEARCH_PROMPT = `# Context
I run a {{language_variant}} website about celebrities and their families, for readers in {{country}}.
Readers search for "{{keyword}}".{{#if secondary_keywords}} Related searches: {{secondary_keywords}}.{{/if}}{{#if example_title}} A title idea I had (guidance only, it may be wrong): "{{example_title}}".{{/if}}
This step is RESEARCH ONLY. Do not write an article.

${STANDING_RULES}

# Instructions
1. Use your web search tool now and run at least 6 different searches: the full name in quotes, name variants (maiden/married names), the name + the famous relative, the name + the relation, and the name + "interview", "memoir", "obituary". Never rely on one query. Open the pages you cite.
   If you cannot search the web in this chat, do not answer from memory and do not give a verdict: answer only with the JSON block, "searches_run": 0 and an empty "facts" list.
2. Identity first: who is this exactly? Is the relationship to the famous person confirmed, and by which sources? Are there other people with the same name that websites mix up?
3. Collect facts, one per entry, each with the page you opened. For each of these give a sourced value, or list it under "not_documented": full name, birth year or date, birthplace, parents, siblings, spouse/partner, adult children, occupation, education, death (if any), public appearances (TV, books, podcasts).
4. The person's own words: up to 5 public quotes, word for word, with outlet and year (as facts of type "quote").
5. Dated events (as facts with a date): oldest first.
6. Conflicts: where sources disagree, give each version with its source. Do not choose.
7. Errors elsewhere: claims that many bio sites repeat without a reliable source, or that mix this person up with someone else.
8. News hook: anything new about this person in the last 12 months, with the date.
9. Privacy: is this person a child (under 18)? A private person who never spoke publicly and has no public role of their own? Any sensitive topic (health, crime, custody, a death)?
10. Unique facts: 3–5 facts from your sources that typical pages about this person do not have.
11. Verdict: WRITE (enough sourced public material for a full article), SHORT (only enough for a short page or a section in a family article), or SKIP (a child, a private person, or not enough reliable sources).

# Answer format
Answer with ONE \`\`\`json code block and nothing else, exactly in this shape:
\`\`\`json
{
 "person": {"name": "", "known_as": "", "relation": "", "status": "public figure | public relative | private person | minor | unclear", "status_reason": ""},
 "identity_confirmed": true,
 "facts": [
  {"fact": "", "type": "birth | family | death | money | career | education | appearance | quote | other", "source_url": "https://…", "outlet": "", "date": "YYYY-MM-DD or YYYY", "source_type": "own post | interview | memoir | obituary | official record | major news | entertainment outlet | other", "confirmations": 1}
 ],
 "not_documented": [""],
 "conflicts": [{"topic": "", "versions": [{"says": "", "source_url": ""}]}],
 "errors_elsewhere": [{"claim": "", "where": ""}],
 "news_hook": {"text": "", "date": "", "source_url": ""},
 "unique_facts": [""],
 "privacy_flags": [""],
 "verdict": "WRITE | SHORT | SKIP",
 "verdict_reason": "",
 "searches_run": 0
}
\`\`\`
"confirmations" = how many independent reliable sources say the same (bio farms that copy each other do not count). "searches_run" = how many web searches you actually ran for this answer. Use only URLs you opened. Do not invent URLs.`;

export const SAFE_TITLES_PROMPT = `Using ONLY the research above (the fact sheet below), suggest titles for an article about {{keyword}}.

Checked fact sheet (JSON):
{{dossier}}

Rules:
- A title may only promise what the fact sheet confirms. No "Net Worth" without a sourced money fact, no "Age" or "Birthday" without a sourced birth date, no "Husband/Wife/Children" without sourced family facts.
- Lead with what makes this person interesting according to the facts (the unique facts, the news hook), not with a template ("Bio, Age, Family, Net Worth").
- Natural headline language for {{country}} readers; 50–65 characters; the name near the start; no clickbait, no question you cannot answer.
{{#if example_title}}- The owner's title idea (guidance only; drop what the facts do not support): "{{example_title}}"
{{/if}}
Write 6 numbered options, then one final line exactly like this:
Recommended Title: <the best title>`;

export const SAFE_ARTICLE_PROMPT = `Write the article "{{selected_title}}" about {{keyword}} for {{language_variant}} readers in {{country}}, using ONLY the checked fact sheet below.

Checked fact sheet (JSON) — the only facts you may use:
{{dossier}}

${STANDING_RULES}

How to write it:
- Start with the answer: the first 100 words say who {{keyword}} is and why people search for them, with the most important sourced fact.
- Then give the reader what other pages lack: use the "unique_facts", the person's own words (quotes, attributed), the dated events as a short timeline, the news hook, and correct the "errors_elsewhere" (say plainly which common claim is not supported).
- Structure follows the facts, not a template: use H2 sections only where you have sourced material. Short is fine; do not pad. No filler sentences, no repeated facts, no generic praise ("testament to", "pivotal", "stands as", "not just … but"), no rule-of-three lists.
- Where sources disagree, say which source says what. Facts listed in "not_documented" are simply left out; do not write "not publicly confirmed" again and again.
- A facts table is optional: only when 4 or more checked facts fit it, under the heading "## {{facts_heading}}", two columns, only checked rows, no "Not confirmed" rows, never net worth/height/zodiac for someone who is not a public figure.
- FAQs are optional: at most 3, only for questions the article above does not already answer, under "## {{faq_heading}}" with each question as "### …" and a short answer.
- End with "## {{sources_heading}}": a bullet list of the sources you used, each as [Outlet – what it is (year)](URL), only URLs from the fact sheet.

Answer format (nothing before it):
SEO Title: <under 60 characters, the name near the start>
Meta Description: <120–155 characters, specific, no hype>
URL Slug: <lowercase-words-with-hyphens>

# {{selected_title}}
<the article in Markdown>`;

export const SAFE_FACT_CHECK_PROMPT = `You are a strict fact-checker for a people article. Check the ARTICLE below against the FACT SHEET (and, where needed, the source pages it links). Search the web to open a source when a claim is unclear.

FACT SHEET (JSON):
{{dossier}}

ARTICLE:
{{article}}

Rules:
1. Go sentence by sentence. Every statement of fact (names, relations, dates, ages, places, jobs, numbers, quotes, events) must be supported by the fact sheet or by a source it links.
2. Remove every sentence (or part of a sentence) that is not supported. Correct a statement ONLY toward what a source says. Never add a new fact, quote, source or URL.
3. Remove net worth, height, weight, zodiac sign and any sensitive private detail (address, health, religion, sexuality, custody, children's details) unless the fact sheet supports it and the person is a public figure.
4. Keep everything else exactly as written: wording, order, headings, the SEO lines, the facts table rows that are supported, the FAQs that are supported, the sources list.
5. If whole sections become empty, remove them.

Answer format (nothing before it):
SEO Title: …
Meta Description: …
URL Slug: …

# <the same title>
<the corrected article in Markdown>

Then, at the very end, ONE \`\`\`json code block:
\`\`\`json
{"removed": ["<each removed claim>"], "corrected": ["<old> → <new>"], "unresolved": [{"sentence": "", "problem": "contradicted | unsupported", "type": "birth | family | death | money | other"}]}
\`\`\``;
