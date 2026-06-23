export const meta = {
  name: 'pr-deep-review',
  description:
    'Repo-agnostic deep PR review: gather PR + conversations, understand the codebase, review across 7 dimensions, adversarially verify every finding, then a final adversarial pass over the whole review. Returns the report plus ready-to-post summary + inline comment artifacts.',
  whenToUse:
    'Thorough/adversarial review of a GitHub pull request. Pass args:{ pr, base?, repo?, focusNotes?, thoroughness? }. Best paired with the pr-deep-review skill, which handles posting.',
  phases: [
    { title: 'Gather', detail: 'one agent: gh pr view/comments/reviews + git diff -> structured inputs' },
    { title: 'Understand', detail: 'parallel readers over touched subsystems + conventions -> repo map' },
    { title: 'Review', detail: '7 review dimensions over the diff' },
    { title: 'Verify', detail: 'dual-lens (reproduce + materiality) adversarial verification of each finding' },
    { title: 'Synthesize', detail: 'merge verified findings -> review report + postable artifacts' },
    { title: 'Adversarial', detail: 'single final adversarial pass: refute, hunt false negatives, recalibrate' },
  ],
}

// ===========================================================================
// Inputs
// ===========================================================================
const PR = args && (args.pr ?? args.number ?? args.prNumber)
const BASE = (args && args.base) || 'main'
const REPO = (args && args.repo) || '' // 'owner/name'; empty => gather agent derives it
const FOCUS = (args && args.focusNotes) || '' // optional reviewer hints / known risk areas
const THOROUGH = (args && args.thoroughness) || 'deep' // 'standard' | 'deep'
if (!PR) throw new Error('pr-deep-review requires args.pr (the pull request number)')

const REPO_HINT = REPO ? `Repo: ${REPO}.` : `Repo: derive with \`gh repo view --json nameWithOwner -q .nameWithOwner\`.`
const DIFF_PATH = `/tmp/pr-${PR}.diff`

// Scale fan-out with thoroughness.
const MAX_AREA_READERS = THOROUGH === 'standard' ? 3 : 6
const VERIFY_LENSES = THOROUGH === 'standard' ? 1 : 2

// ===========================================================================
// PHASE 0 — GATHER  (single agent does all gh/git I/O)
// ===========================================================================
phase('Gather')

const GATHER_SCHEMA = {
  type: 'object',
  properties: {
    repo: { type: 'string' },
    prMeta: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        author: { type: 'string' },
        state: { type: 'string' },
        reviewDecision: { type: 'string' },
        baseRef: { type: 'string' },
        headRef: { type: 'string' },
        headSha: { type: 'string' },
        body: { type: 'string' },
        additions: { type: 'number' },
        deletions: { type: 'number' },
      },
    },
    changedFiles: { type: 'array', items: { type: 'string' } },
    changedTopLevelAreas: { type: 'array', items: { type: 'string' } },
    reviewThreads: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          author: { type: 'string' },
          path: { type: 'string' },
          line: { type: 'string' },
          isResolved: { type: 'boolean' },
          body: { type: 'string' },
        },
      },
    },
    workingTreeMatchesHead: { type: 'boolean' },
    diffPath: { type: 'string' },
    notes: { type: 'string' },
  },
  required: ['prMeta', 'changedFiles', 'diffPath'],
}

const gather = await agent(
  `You are the GATHER step of a PR review. ${REPO_HINT} Target: PR #${PR}, base branch '${BASE}'.\n\nDo all of the following with gh + git and return structured data (do NOT review yet):\n1. Resolve repo (owner/name) if not given.\n2. \`gh pr view ${PR} --json title,author,state,reviewDecision,baseRefName,headRefName,headRefOid,body,additions,deletions,files\` -> prMeta (headSha = headRefOid) and changedFiles (list of file paths). Derive changedTopLevelAreas = unique first path segments (e.g. 'src/admin', or top dir) most useful for grouping.\n3. Inline review comments: \`gh api repos/<repo>/pulls/${PR}/comments --paginate --jq '.[] | {author:.user.login, path, line:(.line // .original_line), in_reply_to:.in_reply_to_id, body}'\`. Also fetch the review summaries via \`gh pr view ${PR} --json reviews\`. For thread resolution status use the GraphQL reviewThreads query (isResolved per thread) and merge it in. Populate reviewThreads with {author, path, line, isResolved, body}. If there are zero review comments, return an empty array.\n4. Write the full unified diff to ${DIFF_PATH}. Prefer \`git diff ${BASE}...HEAD\` when the current branch IS the PR head (compare \`git rev-parse HEAD\` to headRefOid); otherwise use \`gh pr diff ${PR} --patch > ${DIFF_PATH}\`. Set workingTreeMatchesHead accordingly (it tells later agents whether they can read source files directly from the working tree at the PR head).\n5. Set diffPath=${DIFF_PATH}.\n\nReturn the structured object. In notes, flag anything reviewers should know (e.g. working tree not at PR head, huge diff, binary files, missing gh auth).`,
  { label: `gather:pr-${PR}`, phase: 'Gather', schema: GATHER_SCHEMA },
)

if (!gather) throw new Error('Gather phase failed — cannot proceed without PR metadata/diff')

const AREAS = (gather.changedTopLevelAreas || []).slice(0, MAX_AREA_READERS)
const CONV = JSON.stringify(gather.reviewThreads || [])
const WT_NOTE = gather.workingTreeMatchesHead
  ? `The working tree IS at the PR head, so read source files directly with Read/Grep.`
  : `The working tree is NOT at the PR head — rely on the diff at ${gather.diffPath || DIFF_PATH} and \`gh pr diff ${PR}\`; do not assume working-tree files match the PR.`
const BASE_CTX = `PR #${PR} in ${gather.repo || REPO || '(this repo)'} (base ${BASE}). Full diff: ${gather.diffPath || DIFF_PATH} (also \`git diff ${BASE}...HEAD\` / \`gh pr diff ${PR}\`). ${WT_NOTE}\nPR title: ${gather.prMeta?.title || ''}. Changed files: ${(gather.changedFiles || []).join(', ')}.${FOCUS ? `\nReviewer focus hints: ${FOCUS}` : ''}`

log(`Gathered PR #${PR}: ${(gather.changedFiles || []).length} files, ${(gather.reviewThreads || []).length} review comments`)

// ===========================================================================
// PHASE 1 — UNDERSTAND
// ===========================================================================
phase('Understand')

const SUBSYSTEM_SCHEMA = {
  type: 'object',
  properties: {
    subsystem: { type: 'string' },
    purpose: { type: 'string' },
    keyFiles: { type: 'array', items: { type: 'string' } },
    howItWorks: { type: 'string' },
    conventions: { type: 'array', items: { type: 'string' } },
    notesForReview: { type: 'array', items: { type: 'string' } },
  },
  required: ['subsystem', 'purpose', 'howItWorks'],
}

const readerThunks = [
  // Always: project conventions + tooling
  () =>
    agent(
      `Map this project's conventions for a code reviewer. ${BASE_CTX}\n\nRead README / CONTRIBUTING / CLAUDE.md / AGENTS.md if present, the package/build manifest, lint+format config, and the test setup. Then open ONE existing module/feature SIMILAR to what the PR changes and document its idioms (structure, error handling, logging, config access, validation, test style) so deviations in the PR can be flagged. Report the dominant patterns with file:line examples.`,
      { label: 'read:conventions', phase: 'Understand', schema: SUBSYSTEM_SCHEMA },
    ),
  // Always: precise behavior of the change itself
  () =>
    agent(
      `Read the ENTIRE diff and the changed files and summarize the PR's exact behavior precisely, with NO judgement yet. ${BASE_CTX}\n\nTrace the full control/data flow introduced or modified (entry point -> validation -> core logic -> persistence/external calls -> response). Note every externally observable outcome (status codes, return shapes, errors, side effects, writes). List the public surface area added/changed.`,
      { label: 'read:change-behavior', phase: 'Understand', schema: SUBSYSTEM_SCHEMA },
    ),
  // Per touched subsystem
  ...AREAS.map(
    (area) => () =>
      agent(
        `Map the subsystem at \`${area}\` and how this PR fits into it. ${BASE_CTX}\n\nRead the key files under ${area} (and the modules it depends on), and explain its purpose, how it works, the conventions it follows, and anything in this area a reviewer must scrutinize given the PR's changes.`,
        { label: `read:${area}`, phase: 'Understand', schema: SUBSYSTEM_SCHEMA },
      ),
  ),
]

const subsystemMaps = (await parallel(readerThunks)).filter(Boolean)

const REPO_MAP_SCHEMA = {
  type: 'object',
  properties: {
    productPurpose: { type: 'string' },
    architecture: { type: 'string' },
    changeSummary: { type: 'string' },
    keyConventions: { type: 'array', items: { type: 'string' } },
    reviewFocusAreas: { type: 'array', items: { type: 'string' } },
  },
  required: ['productPurpose', 'architecture', 'changeSummary'],
}

const repoMap = await agent(
  `Synthesize a single clear, accurate map of this codebase and how the PR fits in, from these subsystem notes:\n\n${JSON.stringify(subsystemMaps)}\n\nBe concrete about the product purpose, architecture/runtime, what the PR changes, the conventions new code must follow, and the most important areas to scrutinize. This map grounds the review.`,
  { label: 'synthesize-repo-map', phase: 'Understand', schema: REPO_MAP_SCHEMA },
)

log('Repo map synthesized — beginning multi-dimension review')

// ===========================================================================
// PHASE 2 + 3 — REVIEW (per dimension) then VERIFY (per finding), pipelined
// ===========================================================================
phase('Review')

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    dimension: { type: 'string' },
    summary: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] },
          file: { type: 'string' },
          line: { type: 'string' },
          claim: { type: 'string' },
          evidence: { type: 'string' },
          recommendation: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['title', 'severity', 'file', 'claim'],
      },
    },
  },
  required: ['dimension', 'findings'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    findingId: { type: 'string' },
    lens: { type: 'string' },
    verdict: { type: 'string', enum: ['confirmed', 'refuted', 'uncertain'] },
    correctedSeverity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info', 'non-issue'] },
    reasoning: { type: 'string' },
  },
  required: ['verdict', 'reasoning'],
}

const REVIEW_BASE = `You are reviewing ${BASE_CTX}\n\nRepo map for grounding:\n${JSON.stringify(repoMap)}\n\nReviewer conversation threads already on the PR (verify follow-through against CURRENT code; do NOT trust 'resolved'):\n${CONV}\n\nReview your assigned dimension by reading the ACTUAL code (not just the diff). Cite file:line and quote evidence. Only report things you verified against real code. Assign honest severities and calibrate to the change's blast radius. Return findings (an empty array is fine).`

const DIMENSIONS = [
  { key: 'correctness', prompt: `${REVIEW_BASE}\n\nDIMENSION: Correctness & bugs. Trace the changed control/data flow for logic errors, wrong/missing status codes or return shapes, unhandled throws, null/undefined and boundary handling, off-by-one and edge cases, incorrect state transitions, race conditions, and broken invariants. Reproduce each suspected defect against the real code path before reporting.` },
  { key: 'security', prompt: `${REVIEW_BASE}\n\nDIMENSION: Security. Scrutinize authentication/authorization, input validation & injection, secrets/PII handling and logging, replay/CSRF/SSRF, unsafe deserialization, missing access checks, and dependency/protocol misuse. For each issue state clearly whether it is NEW in this PR or a pre-existing convention, and the realistic exploit path.` },
  { key: 'consistency', prompt: `${REVIEW_BASE}\n\nDIMENSION: Conventions & consistency with the existing codebase. Compare the PR against sibling modules: structure, error handling & status mapping, logging, config access, naming, module wiring/registration, validation approach. Flag deviations and dead/unused additions.` },
  { key: 'tests', prompt: `${REVIEW_BASE}\n\nDIMENSION: Tests. Read the added/changed test files. Assess coverage and correctness: do assertions actually pin behavior, or are any vacuous/tautological/false-passing? Identify missing edge cases and untested branches, and whether mocks match real signatures. Note any behavior asserted by tests that diverges from docs.` },
  { key: 'docs-contract', prompt: `${REVIEW_BASE}\n\nDIMENSION: Docs & API/contract accuracy. Cross-check READMEs/docs, API schema/OpenAPI/Swagger annotations, comments/JSDoc, config examples, and CLI/script help against ACTUAL code behavior. Hunt mismatches (wrong/missing status codes, stale comments, field-shape drift, examples that don't work).` },
  { key: 'cleanup', prompt: `${REVIEW_BASE}\n\nDIMENSION: Dead code, simplification & reuse. Find dead/unreachable code, unused imports/exports/config, redundant work, copy-paste artifacts, and opportunities to reuse existing helpers instead of re-implementing. Keep these as quality findings, not bugs.` },
  { key: 'conversation', prompt: `${REVIEW_BASE}\n\nDIMENSION: Reviewer-conversation follow-through. For EACH existing review thread above, open the CURRENT code and decide whether it was genuinely and correctly addressed (not merely 'resolved'), and whether the fix introduced any new issue. Report one finding per thread with addressed=yes/no/partial in the claim plus file:line evidence. If there are no threads, return an empty array. Also note the PR's reviewDecision state if it blocks merge.` },
]

const reviewedByDimension = await pipeline(
  DIMENSIONS,
  (d) => agent(d.prompt, { label: `review:${d.key}`, phase: 'Review', schema: FINDINGS_SCHEMA }),
  (review, d) => {
    const findings = ((review && review.findings) || []).map((f, i) => ({
      ...f,
      id: f.id || `${d.key}-${i + 1}`,
      dimension: d.key,
    }))
    if (findings.length === 0) return []
    return parallel(
      findings.map((f) => () => {
        const lensThunks = [
          () =>
            agent(
              `Adversarially VERIFY this PR-review finding by reading the ACTUAL current code (default to "refuted" if the code does not match the claim or the described effect does not actually occur). ${BASE_CTX}\n\nFinding:\n${JSON.stringify(f)}\n\nOpen the cited file(s), trace the real code path, and decide whether the claimed behavior/defect exists exactly as described. Quote the lines that prove your verdict.`,
              { label: `verify:${f.id}:repro`, phase: 'Verify', schema: VERDICT_SCHEMA },
            ).then((v) => ({ ...(v || {}), lens: 'reproduce', findingId: f.id })),
        ]
        if (VERIFY_LENSES > 1) {
          lensThunks.push(() =>
            agent(
              `Judge the MATERIALITY of this PR-review finding. Repo map:\n${JSON.stringify(repoMap)}\n\nFinding:\n${JSON.stringify(f)}\n\nIs it genuinely worth raising, or a non-issue / acceptable by an existing convention / over-stated severity? Consider the change's blast radius. Return verdict=confirmed if it should be raised (set correctedSeverity), refuted if it is a non-issue/by-convention, uncertain if unclear. Explain.`,
              { label: `verify:${f.id}:material`, phase: 'Verify', schema: VERDICT_SCHEMA },
            ).then((v) => ({ ...(v || {}), lens: 'materiality', findingId: f.id })),
          )
        }
        return parallel(lensThunks).then((verdicts) => ({ finding: f, verdicts: verdicts.filter(Boolean) }))
      }),
    )
  },
)

const allVerified = reviewedByDimension.filter(Boolean).flat().filter(Boolean)
log(`Verified ${allVerified.length} findings across ${DIMENSIONS.length} dimensions`)

// ===========================================================================
// PHASE 4 — SYNTHESIZE review report + postable artifacts
// ===========================================================================
phase('Synthesize')

const REVIEW_REPORT_SCHEMA = {
  type: 'object',
  properties: {
    confirmedFindings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          severity: { type: 'string' },
          file: { type: 'string' },
          line: { type: 'string' },
          description: { type: 'string' },
          recommendation: { type: 'string' },
          verdictSummary: { type: 'string' },
        },
        required: ['title', 'severity', 'file', 'description'],
      },
    },
    refutedOrNonIssues: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string' } } } },
    conversationFollowThrough: { type: 'array', items: { type: 'object', properties: { comment: { type: 'string' }, addressed: { type: 'string' }, evidence: { type: 'string' } } } },
    testAssessment: { type: 'string' },
    docsAssessment: { type: 'string' },
    blockingIssues: { type: 'array', items: { type: 'string' } },
    overallRecommendation: { type: 'string' },
    // Ready-to-post artifacts:
    summaryComment: {
      type: 'string',
      description:
        'Succinct GitHub markdown: one-line merge recommendation, a compact findings table (Severity | Issue | Location), conversation follow-through only if threads exist, a one-line merge gate, and a closing italic automated-review note. No per-finding paragraphs.',
    },
    inlineComments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          line: { type: 'number' },
          side: { type: 'string', enum: ['RIGHT', 'LEFT'] },
          body: {
            type: 'string',
            description:
              'Succinct structured markdown, in order: bold issue name + severity, then `path:line`, a 1–2 sentence description, a "**Fix:**" line, and an optional code snippet (only when it clarifies the fix).',
          },
        },
        required: ['path', 'line', 'body'],
      },
    },
  },
  required: ['confirmedFindings', 'overallRecommendation', 'summaryComment'],
}

// Succinct, fixed structure for every inline comment body (kept tight on purpose).
const INLINE_COMMENT_FORMAT =
  'Each inlineComments[].body MUST be succinct Markdown built from these parts, in this exact order:\n' +
  '  1. A bold issue name, then the severity, e.g. "**Missing null check on body** · High" (Severity = Critical/High/Medium/Low/Info).\n' +
  '  2. On the next line, the location as inline code: `path:line`.\n' +
  '  3. A blank line, then a 1–2 sentence light description of the issue.\n' +
  '  4. A blank line, then a line starting with "**Fix:** " giving the recommended solution in 1–2 sentences.\n' +
  '  5. Optionally, a fenced code snippet — include it ONLY when it makes the fix clearer.\n' +
  'Keep each part tight: no multi-paragraph prose, no extra headings, no boilerplate, no automated-review footer on inline comments. Omit the snippet when the written fix is self-explanatory.'

const reviewReport = await agent(
  `Synthesize the final PR #${PR} review report from these dual-lens-verified findings. Keep a finding as CONFIRMED only if its reproduce lens is not "refuted" and (when present) its materiality lens supports raising it. Dedupe overlapping findings across dimensions and sort by severity. Put refuted/non-issue items in refutedOrNonIssues with a one-line why. Fill conversationFollowThrough (one row per existing review thread, if any). Give clear testAssessment and docsAssessment, list blockingIssues, and an overallRecommendation (approve / approve-with-nits / request-changes) with reasoning. Reflect the PR's reviewDecision (${gather.prMeta?.reviewDecision || 'unknown'}) if it gates merge.\n\nAlso produce SUCCINCT, ready-to-post artifacts:\n- summaryComment: a succinct GitHub markdown comment — lead with a one-line merge recommendation, then a compact findings table (columns: Severity | Issue | Location), then conversation follow-through ONLY if there are existing threads, then a one-line merge gate. No long prose or per-finding paragraphs — the table plus the inline comments carry the detail. End with a single italic line noting it was produced by an automated multi-agent review.\n- inlineComments: an array of {path (repo-relative), line (a line number that exists on the RIGHT/added side of the diff at ${gather.diffPath || DIFF_PATH}), side:'RIGHT', body} for findings that map to a specific changed line. OMIT any finding whose location is not an added/changed line in the diff (those live only in summaryComment), and verify each chosen line is actually present in the diff hunks before including it.\n  ${INLINE_COMMENT_FORMAT}\n\nVerified findings:\n${JSON.stringify(allVerified)}\n\nRepo map:\n${JSON.stringify(repoMap)}`,
  { label: 'synthesize-review', phase: 'Synthesize', schema: REVIEW_REPORT_SCHEMA },
)

// ===========================================================================
// PHASE 5 — FINAL ADVERSARIAL PASS (the key quality unlock; always runs)
// ===========================================================================
phase('Adversarial')

const ADVERSARIAL_SCHEMA = {
  type: 'object',
  properties: {
    overlookedIssues: {
      type: 'array',
      items: { type: 'object', properties: { title: { type: 'string' }, severity: { type: 'string' }, file: { type: 'string' }, line: { type: 'string' }, description: { type: 'string' } }, required: ['title', 'description'] },
    },
    incorrectOrOverstatedFindings: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, problem: { type: 'string' } } } },
    severityAdjustments: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, why: { type: 'string' } } } },
    conversationVerification: { type: 'array', items: { type: 'object', properties: { comment: { type: 'string' }, verdict: { type: 'string' } } } },
    areasChecked: { type: 'array', items: { type: 'string' } },
    finalVerdict: { type: 'string' },
    mergeRecommendation: { type: 'string' },
    confidenceNotes: { type: 'string' },
  },
  required: ['finalVerdict', 'mergeRecommendation'],
}

const adversarial = await agent(
  `You are the FINAL ADVERSARIAL reviewer for PR #${PR}. A full multi-agent review has been done; your job is to make sure NOTHING was overlooked and EVERYTHING is correct. Do not take the report on faith — independently re-read the real code. ${BASE_CTX}\n\nDraft review report to attack:\n${JSON.stringify(reviewReport)}\n\nAll verified findings:\n${JSON.stringify(allVerified)}\n\nRepo map:\n${JSON.stringify(repoMap)}\n\nDo ALL of the following:\n1. Try to REFUTE each confirmed finding — open the code and check it is real and correctly characterized; list any wrong/overstated ones in incorrectOrOverstatedFindings. Where a claim is empirically testable (does X throw? does Y return Z?), verify it concretely rather than from memory.\n2. Hunt for FALSE NEGATIVES the review missed (re-examine the riskiest changed code paths, error handling, concurrency, auth, and any contract/test/doc drift). Add new ones to overlookedIssues.\n3. Sanity-check severities (severityAdjustments).\n4. If there are existing review threads, independently verify each is genuinely resolved in current code (conversationVerification).\n5. Give a final verdict, a clear mergeRecommendation, and confidence notes (including anything you could NOT verify, e.g. tests not executed).\nList the concrete areas you checked in areasChecked.`,
  { label: 'final-adversarial-pass', phase: 'Adversarial', schema: ADVERSARIAL_SCHEMA },
)

return {
  pr: PR,
  repo: gather.repo || REPO,
  headSha: gather.prMeta?.headSha,
  reviewDecision: gather.prMeta?.reviewDecision,
  diffPath: gather.diffPath || DIFF_PATH,
  repoMap,
  reviewReport,
  adversarial,
  allVerified,
}
