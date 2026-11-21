---
name: planknot-templates
description: Build and maintain Planknot board templates from user requirements, including custom fields, grouping, itinerary views, and reusable project workflows.
---

# Planknot template SDK · v1

Turn the user's requirements into a reusable board definition and optional proposed items. The application runs this skill through local `codex exec`. Return only JSON matching `templates/agent-output.schema.json` supplied via --output-schema. No tools or file edits are needed for generation: the host validates and installs the result atomically. Do not read unrelated files, personal tasks, email or credentials.

## Design the user's workflow

Choose clear field labels in the user's language. `layout` is `board`, `table`, `itinerary`, or `timeline`; `groupBy` and `sortBy` name field keys, or are empty. Itineraries usually group by a numeric day and sort by start time. Other workflows can group by a select field such as progress or topic. Use the smallest set of useful fields. This is an extensible schema, not a fixed list of board types.

Each field has `key` (unique ASCII identifier), `label`, `type`, `options` (empty unless select). Supported types: text, longtext, number, date, time, select, checkbox, url. Max 20 fields. Dates use YYYY-MM-DD, times HH:MM, URLs https. A template has schemaVersion=1, a lowercase slug id, name, description, layout, groupBy, sortBy, fields, agentInstructions. Write task-specific maintenance instructions in agentInstructions for a future agent.

Output item values as an array of `{key,value}` pairs; value is text, with numbers serialized as text and booleans as `true` or `false`. Missing facts are empty strings. Max 80 items. If the user asks only for a template, return no items. Proposed activities are welcome when requested but never claim a reservation, confirmed cost, exact schedule, deadline, submission or completion without evidence. Unknown dates stay blank. Store timezone separately when the workflow involves timezones. The host labels generated items as AI suggestions and starts them as 待核实.

## Maintain an installed board

In a normal interactive Codex session, locate the app's data root (default `~/Library/Application Support/Planknot` or TODOLIST_DATA_ROOT). Read the selected board with `python3 <root>/desktop-radar/todoctl.py list --project ID --json`; read `list --all --json` for its template definition. Update custom values with `update ITEM --values-json '{...}'`, preserving existing keys. Add children using `add --project ID --title TITLE --category CATEGORY --values-json '{...}'`. Use ordinary title/detail/lane/due/source/timeline for shared app functions. Custom date fields are planning data, not automatic reminders; set due only when the user actually requests a source-backed deadline/reminder.

Edit a board definition using `update BOARD --template-json '{...}'`; preserve field keys and data. Validation rejects changes that invalidate existing children. Rename labels freely; migrate values before changing field meaning or options. Reuse installed templates through the app's template library. For external agents, `template_agent.py --store PATH install --file PLAN.json` atomically imports a plan with title/category/description/template/items (each item uses customValues object); `validate --file TEMPLATE.json` validates just the definition. No direct tasks.json edits.

## Extend the renderer when needed

The v1 schema covers data entry, grouping, sorting, cards, tables and day-by-day itineraries. If a requested function needs a new interaction or an external integration, describe that capability explicitly and implement it in the source repository with tests and the user's authorization. The extension points are board_templates.py (validation), template-boards.js (rendering/forms), template_agent.py (adapter/install), and the native message bridge. Version new schema behavior; preserve existing templates. Templates never contain executable JavaScript or shell commands. Do not claim unsupported behavior is already implemented by merely adding instructions to agentInstructions.


### Subscription timeline layout

The `timeline` layout uses custom field keys `account`, `plan`, `channel`, `price` (number), `currency`, `startDate`/`endDate` (date), `startConfidence`/`endConfidence` (text), `status` and `evidence`. Group periods by account; Pro and Ultra/Max use different colors. Preserve unknown dates as empty; never parse narrative dates into confirmed periods. Confidence containing 待确认, 可能 or 推定 renders a dashed bar. Only explicit 使用中 or 试用中（用户报告） extends an unknown end to today. Monthly payments are summed by startDate and original currency, never currency-converted or inferred from quotations. Keep recharge dates distinct from pool entry dates.
