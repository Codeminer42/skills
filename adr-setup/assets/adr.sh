#!/usr/bin/env bash
# Checks this repository's Architecture Decision Records: each record's name,
# frontmatter, notes, heading and sections, the relations between records,
# the generated indexes (each folder's README.md lists every record, the first
# folder's INDEX.md only the ones that still stand), the relative links in
# every file agents read, and every place code, docs or the pull request's
# description cite a record. With --base, also that merged records change only
# in their frontmatter and the notes under their title.
# Installed by the adr-setup skill, whose tests cover every rule here. Needs
# bash, git and a POSIX awk; runs on bash 3.2 (macOS) and mawk (Ubuntu) too.
#
#   scripts/adr.sh                       check
#   scripts/adr.sh --base <commit>       also check merged records against <commit>
#   scripts/adr.sh --body-file <file>    also check the citations in a description
#                                        (or set PR_BODY)
#   scripts/adr.sh --fix                 regenerate the indexes, then check
#   scripts/adr.sh --migrate             move each record's "## Status" section
#                                        into its frontmatter, then --fix
#   scripts/adr.sh new "<title>"         create a record from the template
#
# The awk programs are single-quoted on purpose: bash must not expand them.
# shellcheck disable=SC2016
set -euo pipefail
export LC_ALL=C

# Folders that hold records, relative to the repository root. The first one
# also holds INDEX.md, the decisions in effect from every folder.
ADR_DIRS=(docs/adr)

# Files agents read as instructions. Every relative link in them must resolve.
GUIDE='(^|/)(AGENTS|CLAUDE|GEMINI)\.md$|^(README|CONTRIBUTING)\.md$|^\.github/copilot-instructions\.md$|^\.cursor/rules/|^\.claude/.+\.md$'

# Files that are prose. A citation of a record that no longer stands warns in
# them, and fails anywhere else (code, config, CI).
DOC_FILE='\.(md|mdx|markdown|txt|rst|adoc)$'

WORD_LIMIT=800
# The longest file name an eCryptfs-encrypted home folder holds.
MAX_FILE_NAME=143
SKIPPED_DIRECTORY='(^|/)(node_modules|vendor|\.git|dist|build|coverage|target|\.venv|venv|__pycache__|\.next|\.turbo)/'
SKIPPED_FILE='(^|/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Gemfile\.lock|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|go\.sum|mix\.lock|Podfile\.lock)$'
CITATION_CANDIDATE='[0-9]{12}-[a-z0-9]|ADR[- #]?[0-9]'
LARGEST_SCANNED_FILE=1048576

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
root=$(git -C "$here" rev-parse --show-toplevel 2>/dev/null) || root=$(cd "$here/.." && pwd -P)
script=${here#"$root"/}/$(basename "${BASH_SOURCE[0]}")
fix_hint="; run $script --fix"
cd "$root"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
: >"$work/violations"
: >"$work/warnings"

violation() { printf '%s\n' "$1" >>"$work/violations"; }
# A warning has a path or "-", a line number or "-", and a message.
warning() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >>"$work/warnings"; }

# Functions every awk program below shares. Data comes in through ENVIRON,
# never -v, so awk does not read backslashes in titles as escapes.
AWK_LIB='
BEGIN {
  STEM_RE = "[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[a-z0-9]+(-[a-z0-9]+)*"
  ID_RE = "^ADR-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]$"
  # The relations a later record sets on an earlier one, in index order.
  KEYS = 4
  KEY[1] = "superseded_by";           OUT[1] = "superseded by";        IN[1] = "supersedes"
  KEY[2] = "partially_superseded_by"; OUT[2] = "partly superseded by"; IN[2] = "partly supersedes"
  KEY[3] = "revised_by";              OUT[3] = "revised by";           IN[3] = "revises"
  KEY[4] = "extended_by";             OUT[4] = "extended by";          IN[4] = "extends"
}
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
function capital(s) { return toupper(substr(s, 1, 1)) substr(s, 2) }
function replace_all(s, from, to,   out, at) {
  out = ""
  while ((at = index(s, from)) > 0) { out = out substr(s, 1, at - 1) to; s = substr(s, at + length(from)) }
  return out s
}
function stem_of(file) { sub(/^.*\//, "", file); sub(/\.md$/, "", file); return file }
function dir_of(path) { if (!sub(/\/[^\/]*$/, "", path)) return "."; return path }
function valid_record_name(file,   month, day, hour, minute) {
  if (file !~ /^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[a-z0-9]+(-[a-z0-9]+)*\.md$/) return 0
  month = substr(file, 5, 2) + 0; day = substr(file, 7, 2) + 0
  hour = substr(file, 9, 2) + 0; minute = substr(file, 11, 2) + 0
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour <= 23 && minute <= 59
}
function in_records(path,   count, dirs, i) {
  count = split(ENVIRON["ALL_DIRS"], dirs, "\n")
  for (i = 1; i <= count; i++) if (dirs[i] != "" && index(path, dirs[i] "/") == 1) return 1
  return 0
}
# The path from folder "from" to "to", starting with ./ or ../.
function rel_path(from, to,   f, t, nf, nt, i, k, out) {
  nf = from == "." ? 0 : split(from, f, "/")
  nt = split(to, t, "/")
  i = 1
  while (i <= nf && i < nt && f[i] == t[i]) i++
  out = ""
  for (k = i; k <= nf; k++) out = out "../"
  for (k = i; k <= nt; k++) out = out t[k] (k < nt ? "/" : "")
  return substr(out, 1, 3) == "../" ? out : "./" out
}
# Resolves "." and ".." in a repository-relative path; "" when it climbs out.
function normal_path(path,   parts, count, i, depth, kept, out) {
  count = split(path, parts, "/"); depth = 0
  for (i = 1; i <= count; i++) {
    if (parts[i] == "" || parts[i] == ".") continue
    if (parts[i] == "..") { if (depth == 0) return ""; depth--; continue }
    kept[++depth] = parts[i]
  }
  out = ""
  for (i = 1; i <= depth; i++) out = out (i > 1 ? "/" : "") kept[i]
  return out
}
# Drops the comments that open on this line; in_comment carries one that does
# not close onto the next line.
function drop_comments(text,   open, rest, closing) {
  while ((open = index(text, "<!--")) > 0) {
    rest = substr(text, open + 4)
    closing = index(rest, "-->")
    if (!closing) { text = substr(text, 1, open - 1); in_comment = 1; break }
    text = substr(text, 1, open - 1) substr(rest, closing + 3)
  }
  return text
}
function uncomment(text,   closing) {
  if (in_comment) {
    closing = index(text, "-->")
    if (!closing) return ""
    text = substr(text, closing + 3); in_comment = 0
  }
  return drop_comments(text)
}
# The line without comments and fenced code.
function unfenced(text,   closing) {
  if (in_comment) {
    closing = index(text, "-->")
    if (!closing) return ""
    text = substr(text, closing + 3); in_comment = 0
  } else if (text ~ /^[ \t]*(```|~~~)/) {
    in_fence = !in_fence
    return ""
  }
  if (in_fence) return ""
  return drop_comments(text)
}
# What markdown renders as prose: no comments, no fenced or inline code.
function prose(text) {
  text = unfenced(text)
  gsub(/`[^`]*`/, "", text)
  return text
}
# Reads a "> ..." note under a title. Sets NOTE_KEY to the relation it states
# ("" for none), NOTE_VERB to its wording and NOTE_STEM to the first record it
# names after the verb ("" for none).
function read_note(note,   rest) {
  NOTE_KEY = ""; NOTE_VERB = ""; NOTE_STEM = ""
  rest = tolower(note)
  sub(/^>[ \t]*/, "", rest)
  if (rest ~ /^partly superseded by/) { NOTE_KEY = KEY[2]; NOTE_VERB = "Partly superseded by" }
  else if (rest ~ /^partially superseded by/) { NOTE_KEY = KEY[2]; NOTE_VERB = "Partially superseded by" }
  else if (rest ~ /^superseded by/) { NOTE_KEY = KEY[1]; NOTE_VERB = "Superseded by" }
  else if (rest ~ /^revised by/) { NOTE_KEY = KEY[3]; NOTE_VERB = "Revised by" }
  else if (rest ~ /^extended by/) { NOTE_KEY = KEY[4]; NOTE_VERB = "Extended by" }
  else return
  rest = substr(rest, length(NOTE_VERB) + 1)
  if (match(rest, STEM_RE)) NOTE_STEM = substr(rest, RSTART, RLENGTH)
}
# Reads the record at path. Sets R_title, R_sections ("|"-joined), R_fm (it
# opens with frontmatter), R_fm_error, R_status, R_keys (newline-joined),
# R_rel[key] (space-joined stems), R_scalar[key] (a relation not written as a
# list), R_notes and R_note[1..R_notes] (the "> ..." lines under the title),
# R_context, and from an earlier setup'"'"'s "## Status" section R_status_section,
# R_legacy (its status) and R_legacy_by (the stem that superseded it).
function parse_record(path,   line, state, section, in_status, joined, parts, key, value, items, count, k, out, text, target) {
  R_title = ""; R_sections = "|"; R_fm = 0; R_fm_error = ""; R_status = ""; R_keys = ""
  split("", R_rel); split("", R_scalar); R_notes = 0; split("", R_note); R_context = ""
  R_status_section = 0; R_legacy = ""; R_legacy_by = ""
  state = "start"; in_comment = 0; in_status = 0; joined = ""; parts = 0; section = ""
  while ((getline line < path) > 0) {
    sub(/\r$/, "", line)
    if (state == "start") {
      state = "preamble"
      if (line == "---") { state = "fm"; R_fm = 1; continue }
    }
    if (state == "fm") {
      if (line == "---") { state = "preamble"; continue }
      if (trim(line) == "") continue
      if (!match(line, /^[a-z_]+:/)) {
        if (R_fm_error == "") R_fm_error = "has an unreadable line \"" line "\""
        continue
      }
      key = substr(line, 1, RLENGTH - 1); value = trim(substr(line, RLENGTH + 1))
      R_keys = R_keys key "\n"
      if (key == "status") { R_status = value; continue }
      if (value ~ /^\[.*\]$/) {
        count = split(substr(value, 2, length(value) - 2), items, ",")
        out = ""
        for (k = 1; k <= count; k++) {
          items[k] = trim(items[k])
          if (items[k] != "") out = out (out != "" ? " " : "") items[k]
        }
        R_rel[key] = out
      } else R_scalar[key] = value
      continue
    }
    if (substr(line, 1, 3) == "## ") {
      state = "body"
      section = trim(substr(line, 4))
      R_sections = R_sections section "|"
      in_status = section == "Status" && !R_status_section
      if (in_status) R_status_section = 1
      continue
    }
    if (state == "preamble") {
      text = uncomment(line)
      if (R_title == "" && text ~ /^# ./) { R_title = trim(substr(text, 3)); continue }
      if (substr(text, 1, 1) == ">") R_note[++R_notes] = line
      continue
    }
    if (in_status) joined = (parts++ ? joined " " : "") uncomment(line)
    else if (section == "Context") R_context = R_context line "\n"
  }
  close(path)
  if (state == "fm") R_fm_error = "is not closed by a \"---\" line"
  gsub(/[ \t]+/, " ", joined)
  joined = trim(joined)
  if (joined ~ /^(Proposed|Accepted|Rejected|Deprecated)$/) R_legacy = tolower(joined)
  else if (joined ~ /^Superseded by \[[^]]+\]\((\.\/)?[^) \t]+\)$/) {
    target = joined
    sub(/^.*\]\(/, "", target); sub(/\)$/, "", target)
    R_legacy = "superseded"; R_legacy_by = stem_of(target)
  }
}
# The record without its frontmatter, the notes under its title and an
# earlier setup'"'"'s "## Status" section: the part a merged record never changes.
function decision_text(path,   line, state, out, pending, skip) {
  out = ""; pending = ""; state = "start"; skip = 0
  while ((getline line < path) > 0) {
    sub(/\r$/, "", line)
    if (state == "start") {
      state = "preamble"
      if (line == "---") { state = "fm"; continue }
    }
    if (state == "fm") { if (line == "---") state = "preamble"; continue }
    if (substr(line, 1, 3) == "## ") { state = "body"; skip = trim(substr(line, 4)) == "Status" }
    if (state == "preamble") {
      if (trim(line) != "" && substr(line, 1, 1) != ">") out = out line "\n"
      continue
    }
    if (skip) continue
    if (line == "") { pending = pending "\n"; continue }
    out = out pending line "\n"; pending = ""
  }
  close(path)
  return out
}
'

# Reads every record, then checks them, their relations, the indexes, links,
# citations and the description; with MODE=fix writes the indexes instead,
# and with MODE=migrate converts earlier records first.
CHECK_AWK='
function v(message) { print "V\t" message }
function w(path, line, message) { print "W\t" path "\t" line "\t" message }
function exists(path,   probe, found) {
  found = (getline probe < path) >= 0
  if (found) close(path)
  return found
}
function load_records(   entry, part, count, k, n) {
  count = 0
  while ((getline entry < ENVIRON["RECORDS"]) > 0) {
    split(entry, part, "\t")
    count++
    rdir[count] = part[1]; rfile[count] = part[2]; rpath[count] = part[1] "/" part[2]
    rstem[count] = stem_of(part[2])
    parse_record(rpath[count])
    rtitle[count] = R_title; rsections[count] = R_sections; rfm[count] = R_fm
    rfm_error[count] = R_fm_error; rkeys[count] = R_keys; rcontext[count] = R_context
    rstatus_section[count] = R_status_section; rlegacy[count] = R_legacy
    # A record from an earlier setup still reads, so the indexes stay right
    # until --migrate converts it.
    rstatus[count] = R_fm ? R_status : R_legacy
    for (k = 1; k <= KEYS; k++) {
      rel[count, k] = R_fm ? R_rel[KEY[k]] : (k == 1 ? R_legacy_by : "")
      if (KEY[k] in R_scalar) rscalar[count, k] = R_scalar[KEY[k]]
    }
    rnotes[count] = R_notes
    for (n = 1; n <= R_notes; n++) rnote[count, n] = R_note[n]
    if (rstem[count] in by_stem) twin[count] = by_stem[rstem[count]]
    else by_stem[rstem[count]] = count
    rid[count] = "ADR-" substr(part[2], 1, 12)
    if (rid[count] in by_id) id_twin[count] = by_id[rid[count]]
    else by_id[rid[count]] = count
  }
  close(ENVIRON["RECORDS"])
  resolve_ids(count)
  return count
}
# A relation may name a record by its ID (ADR-YYYYMMDDHHMM) or by its file
# name without .md; from here on, every relation holds file names.
function resolve_ids(count,   i, k, n, items, size, out) {
  for (i = 1; i <= count; i++) for (k = 1; k <= KEYS; k++) {
    size = split(rel[i, k], items, " ")
    out = ""
    for (n = 1; n <= size; n++) {
      if (items[n] ~ ID_RE && (items[n] in by_id)) items[n] = rstem[by_id[items[n]]]
      out = out (out != "" ? " " : "") items[n]
    }
    rel[i, k] = out
  }
}
function has_rel(i, k, stem) { return index(" " rel[i, k] " ", " " stem " ") > 0 }
function check_records(   i, j, k, n, s, sections, path, key, keys, count, items, stem, named, line, found) {
  split("Context Decision Consequences", sections, " ")
  for (i = 1; i <= records; i++) {
    path = rpath[i]
    if (i in twin) v(path ": " rstem[i] " is already a record, in " rpath[twin[i]])
    else if (i in id_twin) v(path ": its ID " rid[i] " is already taken by " rpath[id_twin[i]] "; give one of them another timestamp")
    if (rtitle[i] == "") v(path ": has no \"# <decision title>\" heading")
    else if (index(rtitle[i], "{{")) v(path ": the heading is still the template'"'"'s placeholder")
    for (s = 1; s <= 3; s++) if (!index(rsections[i], "|" sections[s] "|")) v(path ": has no \"## " sections[s] "\" section")
    if (!rfm[i]) {
      v(path ": has no frontmatter; a record opens with its status between \"---\" lines" (rstatus_section[i] ? " (run " ENVIRON["SCRIPT"] " --migrate)" : ""))
      continue
    }
    if (rstatus_section[i]) v(path ": has a \"## Status\" section; the status lives in the frontmatter")
    if (rfm_error[i] != "") { v(path ": the frontmatter " rfm_error[i]); continue }
    count = split(rkeys[i], keys, "\n")
    for (n = 1; n <= count; n++) {
      key = keys[n]
      if (key == "" || key == "status") continue
      found = 0
      for (k = 1; k <= KEYS; k++) if (KEY[k] == key) found = 1
      if (!found) v(path ": unknown frontmatter key \"" key "\" (allowed: status, superseded_by, partially_superseded_by, revised_by, extended_by)")
    }
    for (k = 1; k <= KEYS; k++) if ((i, k) in rscalar) v(path ": " KEY[k] " is a list; write it as [" rscalar[i, k] "]")
    if (rstatus[i] !~ /^(proposed|accepted|rejected|deprecated|superseded)$/)
      v(path ": status \"" rstatus[i] "\" is not one of proposed, accepted, rejected, deprecated, superseded")
    if (rstatus[i] == "superseded" && rel[i, 1] == "") v(path ": status superseded names no superseded_by")
    if (rstatus[i] != "superseded" && rel[i, 1] != "" && rstatus[i] ~ /^(proposed|accepted|rejected|deprecated)$/)
      v(path ": superseded_by is set, so the status is superseded, not " rstatus[i])
    for (k = 1; k <= KEYS; k++) {
      count = split(rel[i, k], items, " ")
      for (n = 1; n <= count; n++) {
        stem = items[n]
        if (!(stem in by_stem)) { v(path ": " KEY[k] " names " stem ", which is not a record"); continue }
        j = by_stem[stem]
        if (j == i) { v(path ": " KEY[k] " names the record itself"); continue }
        if (substr(rfile[j], 1, 12) < substr(rfile[i], 1, 12)) v(path ": " KEY[k] " names " stem ", which is older")
        else if (rstatus[j] == "proposed" || rstatus[j] == "rejected")
          v(path ": " KEY[k] " names " stem ", which is " rstatus[j] "; only a decision in effect changes another")
        named = 0
        for (line = 1; line <= rnotes[i]; line++) if (index(rnote[i, line], stem)) named = 1
        if (!named) v(path ": " KEY[k] " " stem " has no \"> ...\" note under the title naming it")
      }
    }
    for (line = 1; line <= rnotes[i]; line++) {
      read_note(rnote[i, line])
      if (NOTE_KEY == "") continue
      if (NOTE_STEM == "") { v(path ": the note \"" NOTE_VERB "\" names no record on its line"); continue }
      for (k = 1; k <= KEYS; k++) if (KEY[k] == NOTE_KEY) break
      if (!has_rel(i, k, NOTE_STEM)) v(path ": the note says \"" NOTE_VERB " " NOTE_STEM "\" but the frontmatter has no " NOTE_KEY ": [" NOTE_STEM "]")
    }
  }
}
function escape_cell(text) { return replace_all(text, "|", "\\|") }
# A record stands until it is deprecated or superseded. Rejected ones stand
# too: they keep anyone from proposing the same thing again blindly.
function stands(i) { return rstatus[i] ~ /^(proposed|accepted|rejected)$/ }
function title_of(i) { return rtitle[i] != "" ? rtitle[i] : rstem[i] }
function link_to(i, from) { return "[" escape_cell(title_of(i)) "](" rel_path(from, rpath[i]) ")" }
# The status, then each relation to a later record, then each relation from
# an earlier one: "Accepted; extended by [..](..); supersedes [..](..)".
function status_cell(i, from,   out, k, n, count, items, j, list) {
  out = rstatus[i] ~ /^(proposed|accepted|rejected|deprecated)$/ ? rstatus[i] : ""
  for (k = 1; k <= KEYS; k++) {
    list = ""
    count = split(rel[i, k], items, " ")
    for (n = 1; n <= count; n++) if (items[n] in by_stem && by_stem[items[n]] != i) list = list (list != "" ? ", " : "") link_to(by_stem[items[n]], from)
    if (list != "") out = out (out != "" ? "; " : "") OUT[k] " " list
  }
  for (k = 1; k <= KEYS; k++) {
    list = ""
    for (j = 1; j <= records; j++) if (j != i && has_rel(j, k, rstem[i])) list = list (list != "" ? ", " : "") link_to(j, from)
    if (list != "") out = out (out != "" ? "; " : "") IN[k] " " list
  }
  if (out == "") out = rstatus[i] != "" ? rstatus[i] : "unknown"
  return capital(out)
}
# Fills expected[1..n] with the index rows for dir, links relative to from,
# and returns n: every record, or with standing set only those that stand.
function index_rows(dir, standing, from,   i, count) {
  count = 0
  for (i = 1; i <= records; i++) {
    if (rdir[i] != dir || (standing && !stands(i))) continue
    expected[++count] = rid[i] " | " link_to(i, from) " | " status_cell(i, from)
  }
  return count
}
function read_lines(path,   line, count) {
  count = 0
  while ((getline line < path) > 0) { sub(/\r$/, "", line); L[++count] = line }
  close(path)
  return count
}
function starts_row(line) { sub(/^[ \t]+/, "", line); return substr(line, 1, 1) == "|" }
function row_text(line,   count, parts, i, cell, out) {
  line = trim(line); sub(/^\|/, "", line); sub(/\|$/, "", line)
  line = replace_all(line, "\\|", "\001")
  count = split(line, parts, "|")
  out = ""; separator = 1
  for (i = 1; i <= count; i++) {
    cell = parts[i]; gsub(/[ \t]+/, " ", cell); cell = replace_all(trim(cell), "\001", "\\|")
    if (cell !~ /^:?-+:?$/) separator = 0
    cells[i] = cell
    out = out (i > 1 ? " | " : "") cell
  }
  cell_count = count
  return out
}
# The file name a row links to, from its Decision cell.
function linked_file(row,   cell) {
  row_text(row)
  cell = cell_count >= 2 ? cells[2] : ""
  if (!match(cell, /\]\([^) \t]+\)/)) return ""
  cell = substr(cell, RSTART + 2, RLENGTH - 3)
  sub(/^.*\//, "", cell)
  return cell
}
# Fills actual[1..n] with the rows of the tables in L[from..to], headers and
# separators left out, and returns n.
function table_rows(from, to,   i, text, rows) {
  rows = 0
  for (i = from; i <= to; i++) {
    if (!starts_row(L[i])) continue
    text = row_text(L[i])
    if (separator || text == "ID | Decision | Status" || text == "Date | Decision | Status") continue
    actual[++rows] = text
    actual_line[rows] = L[i]
  }
  return rows
}
# Compares actual[1..rows] with expected[1..count] and names each difference.
function compare_rows(path, standing, rows, count,   i, same, problems, file, row_for, files, j) {
  same = rows == count
  for (i = 1; same && i <= count; i++) if (actual[i] != expected[i]) same = 0
  if (same) return
  problems = 0
  split("", row_for); split("", files)
  for (i = 1; i <= rows; i++) row_for[linked_file(actual_line[i])] = actual[i]
  for (i = 1; i <= count; i++) {
    file = linked_file("|" expected[i] "|")
    files[file] = 1
    if (!(file in row_for)) { v(path ": the index has no row for " file ENVIRON["FIX_HINT"]); problems++ }
    else if (row_for[file] != expected[i]) {
      v(path ": the index row for " file " reads \"" row_for[file] "\", the records say \"" expected[i] "\"" ENVIRON["FIX_HINT"]); problems++
    }
  }
  for (i = 1; i <= rows; i++) {
    file = linked_file(actual_line[i])
    j = stem_of(file)
    if (file != "" && j in by_stem && !(file in files))
      v(path ": the index lists " file ", which is " rstatus[by_stem[j]] "; it lists only records that still stand" ENVIRON["FIX_HINT"])
    else if (file == "" || !(file in files)) v(path ": the index lists " (file != "" ? file : actual[i]) ", which is not a record" ENVIRON["FIX_HINT"])
    else continue
    problems++
  }
  if (!problems) v(path ": the index rows are out of order, oldest first" ENVIRON["FIX_HINT"])
}
# Finds the generated region in L[1..n]: sets G_begin and G_end, 0 if none.
function find_region(n,   i) {
  G_begin = 0; G_end = 0
  for (i = 1; i <= n; i++) {
    if (!G_begin && index(L[i], "<!-- BEGIN GENERATED") == 1) G_begin = i
    else if (G_begin && index(L[i], "<!-- END GENERATED") == 1) { G_end = i; return }
  }
}
function check_readme(dir,   path, n, rows, count) {
  path = dir "/README.md"
  if (!exists(path)) { v(path ": is missing; it holds the index of every record"); return }
  n = read_lines(path)
  find_region(n)
  if (!G_end) { v(path ": has no generated index between \"<!-- BEGIN GENERATED\" and \"<!-- END GENERATED\" lines" ENVIRON["FIX_HINT"]); return }
  rows = table_rows(G_begin + 1, G_end - 1)
  count = index_rows(dir, 0, dir)
  compare_rows(path, 0, rows, count)
}
# Writes INDEX.md into E[1..m] and returns m; every row also goes into all[].
function render_standing(first_line,   m, d, count, i) {
  m = 0; standing_rows = 0
  E[++m] = first_line != "" ? first_line : "<!-- Generated by " ENVIRON["SCRIPT"] ": do not edit; change the records, then run " ENVIRON["SCRIPT"] " --fix -->"
  E[++m] = ""; E[++m] = "# Decisions in effect"; E[++m] = ""
  E[++m] = "The decisions that still stand, oldest first: accepted and proposed ones, and rejected ones so nobody proposes them again. A deprecated or superseded record is left out; the record that superseded it names it. " \
    (dir_count > 1 ? "Each folder'"'"'s README.md lists every record it holds." : "[README.md](./README.md) lists every record.")
  for (d = 1; d <= dir_count; d++) {
    if (dir_count > 1) { E[++m] = ""; E[++m] = "## [`" dirs[d] "/`](" rel_path(FIRST, dirs[d] "/README.md") ")" }
    E[++m] = ""; E[++m] = "| ID | Decision | Status |"; E[++m] = "| --- | --- | --- |"
    count = index_rows(dirs[d], 1, FIRST)
    for (i = 1; i <= count; i++) { E[++m] = "| " expected[i] " |"; all[++standing_rows] = expected[i] }
  }
  return m
}
function generated_header(line) { return index(line, "<!-- Generated") == 1 }
function check_standing(   path, n, m, i, a, e, same, rows) {
  path = FIRST "/INDEX.md"
  if (!exists(path)) { v(path ": is missing; it lists the decisions in effect" ENVIRON["FIX_HINT"]); return }
  n = read_lines(path)
  m = render_standing("")
  a = 0; e = 0
  for (i = 1; i <= n; i++) if (!starts_row(L[i])) A[++a] = L[i]
  for (i = 1; i <= m; i++) if (!starts_row(E[i])) B[++e] = E[i]
  same = a == e
  for (i = 1; same && i <= a; i++) if (A[i] != B[i] && !(i == 1 && generated_header(A[i]))) same = 0
  if (!same) v(path ": the text around the tables is not what the check generates" ENVIRON["FIX_HINT"])
  rows = table_rows(1, n)
  for (i = 1; i <= standing_rows; i++) expected[i] = all[i]
  compare_rows(path, 1, rows, standing_rows)
}
function write_out(out, count,   i) {
  for (i = 1; i <= count; i++) print O[i] > out
  close(out)
}
# The "## Index" section of an older README: T_heading, T_end, and its first
# table T_start..T_stop - 1 (T_start is 0 when it has none).
function index_table(n,   i) {
  T_heading = 0; T_end = n + 1; T_start = 0; T_stop = 0
  for (i = 1; i <= n; i++) if (trim(L[i]) == "## Index") { T_heading = i; break }
  if (!T_heading) return
  for (i = T_heading + 1; i <= n; i++) if (L[i] ~ /^##? /) { T_end = i; break }
  for (i = T_heading + 1; i < T_end; i++) if (starts_row(L[i])) { T_start = i; break }
  if (!T_start) return
  for (T_stop = T_start; T_stop < T_end && starts_row(L[T_stop]); T_stop++) ;
}
function fix_readme(dir, out,   path, n, count, i, m, r, at) {
  path = dir "/README.md"
  if (!exists(path)) return
  n = read_lines(path)
  find_region(n)
  count = index_rows(dir, 0, dir)
  r = 0
  G[++r] = G_end ? L[G_begin] : "<!-- BEGIN GENERATED by " ENVIRON["SCRIPT"] " --fix: do not edit; change the records, then run it -->"
  G[++r] = ""; G[++r] = "| ID | Decision | Status |"; G[++r] = "| --- | --- | --- |"
  for (i = 1; i <= count; i++) G[++r] = "| " expected[i] " |"
  G[++r] = ""
  G[++r] = G_end ? L[G_end] : "<!-- END GENERATED by " ENVIRON["SCRIPT"] " -->"
  m = 0
  if (G_end) {
    for (i = 1; i < G_begin; i++) O[++m] = L[i]
    for (i = 1; i <= r; i++) O[++m] = G[i]
    for (i = G_end + 1; i <= n; i++) O[++m] = L[i]
  } else {
    index_table(n)
    if (T_start) {
      for (i = 1; i < T_start; i++) O[++m] = L[i]
      for (i = 1; i <= r; i++) O[++m] = G[i]
      for (i = T_stop; i <= n; i++) O[++m] = L[i]
    } else if (T_heading) {
      at = T_end
      while (at - 1 > T_heading && trim(L[at - 1]) == "") at--
      for (i = 1; i < at; i++) O[++m] = L[i]
      O[++m] = ""
      for (i = 1; i <= r; i++) O[++m] = G[i]
      if (T_end <= n) O[++m] = ""
      for (i = T_end; i <= n; i++) O[++m] = L[i]
    } else {
      while (n > 0 && trim(L[n]) == "") n--
      for (i = 1; i <= n; i++) O[++m] = L[i]
      O[++m] = ""; O[++m] = "## Index"; O[++m] = ""
      for (i = 1; i <= r; i++) O[++m] = G[i]
    }
  }
  write_out(out, m)
  print "F\t" path "\t" out
}
function fix_standing(out,   path, first, n, m, i) {
  path = FIRST "/INDEX.md"
  first = ""
  if (exists(path)) { n = read_lines(path); if (n && generated_header(L[1])) first = L[1] }
  m = render_standing(first)
  for (i = 1; i <= m; i++) O[i] = E[i]
  write_out(out, m)
  print "F\t" path "\t" out
}
# Rewrites a record from an earlier setup: its "## Status" section becomes
# frontmatter, and a supersession gets its note under the title.
function migrate(i, out,   n, m, k, skip, titled, j) {
  if (rfm[i] || !rstatus_section[i]) return
  if (rlegacy[i] == "") { print "M\t" rpath[i]; return }
  n = read_lines(rpath[i])
  m = 0
  O[++m] = "---"; O[++m] = "status: " rlegacy[i]
  if (rel[i, 1] != "") O[++m] = "superseded_by: [" rel[i, 1] "]"
  O[++m] = "---"; O[++m] = ""
  skip = 0; titled = 0
  for (k = 1; k <= n; k++) {
    if (substr(L[k], 1, 3) == "## ") skip = trim(substr(L[k], 4)) == "Status"
    if (skip) continue
    O[++m] = L[k]
    if (!titled && L[k] ~ /^# ./) {
      titled = 1
      if (rel[i, 1] != "") {
        j = rel[i, 1] in by_stem ? by_stem[rel[i, 1]] : 0
        O[++m] = ""
        O[++m] = "> Superseded by [" (j ? title_of(j) : rel[i, 1]) "](" (j ? rel_path(rdir[i], rpath[j]) : "./" rel[i, 1] ".md") ")."
      }
    }
  }
  write_out(out, m)
  print "F\t" rpath[i] "\t" out
}
# Prints an L line for every relative link target in a document.
function extract_links(path,   line, rest, target, at) {
  in_comment = 0; in_fence = 0
  while ((getline line < path) > 0) {
    sub(/\r$/, "", line)
    line = prose(line)
    rest = line
    while (match(rest, /\]\([ \t]*/)) {
      rest = substr(rest, RSTART + RLENGTH)
      if (substr(rest, 1, 1) == "<" && (at = index(rest, ">")) > 0) {
        target = substr(rest, 2, at - 2); rest = substr(rest, at + 1)
      } else if (match(rest, /^[^) \t]+/)) {
        target = substr(rest, 1, RLENGTH); rest = substr(rest, RLENGTH + 1)
      } else continue
      link(path, target)
    }
    if (match(line, /^ ? ? ?\[[^]^][^]]*\]:[ \t]*/)) {
      rest = substr(line, RSTART + RLENGTH)
      if (substr(rest, 1, 1) == "<" && (at = index(rest, ">")) > 0) link(path, substr(rest, 2, at - 2))
      else if (match(rest, /^[^ \t>]+/)) link(path, substr(rest, 1, RLENGTH))
    }
  }
  close(path)
}
function link(path, target,   file, at) {
  if (target ~ /^[A-Za-z][A-Za-z0-9+.-]*:/ || substr(target, 1, 2) == "//") return
  file = target
  if ((at = index(file, "#")) > 0) file = substr(file, 1, at - 1)
  if ((at = index(file, "?")) > 0) file = substr(file, 1, at - 1)
  file = replace_all(file, "%20", " ")
  if (file == "") return
  print "L\t" path "\t" target "\t" file
}
function word_char(c) { return c ~ /^[A-Za-z0-9_]$/ }
function superseders(i,   count, items, n, out) {
  count = split(rel[i, 1], items, " ")
  out = ""
  for (n = 1; n <= count; n++) out = out (out != "" ? ", " : "") (items[n] in by_stem ? rid[by_stem[items[n]]] : items[n])
  return out
}
# Calls found_stem(stem, line, text) for each record the line cites, by file
# name or by ID, and found_number(text, line) for each one by number.
function scan_citations(line, number,   pos, rest, start, stem, before, after, digits, id) {
  for (pos = 1; match(rest = substr(line, pos), STEM_RE); ) {
    start = pos + RSTART - 1
    stem = substr(rest, RSTART, RLENGTH)
    before = start > 1 ? substr(line, start - 1, 1) : ""
    after = substr(line, start + RLENGTH, 1)
    if (word_char(before) || before == "-" || word_char(after) || after == "-") { pos = start + 1; continue }
    pos = start + RLENGTH
    found_stem(stem, number, stem)
  }
  for (pos = 1; match(rest = substr(line, pos), /ADR[- #]?[0-9]+/); ) {
    start = pos + RSTART - 1
    stem = substr(rest, RSTART, RLENGTH)
    before = start > 1 ? substr(line, start - 1, 1) : ""
    after = substr(line, start + RLENGTH, 1)
    digits = stem; sub(/^ADR[- #]?/, "", digits)
    if (word_char(before) || word_char(after) || (length(digits) > 4 && length(digits) != 12)) { pos = start + 1; continue }
    pos = start + RLENGTH
    if (length(digits) <= 4) { found_number(stem, number); continue }
    id = "ADR-" digits
    found_stem((id in by_id) ? rstem[by_id[id]] : id, number, stem)
  }
}
function found_stem(stem, number, text,   i, message) {
  citations++
  if (scanning == "description") {
    if (!(stem in d_lines)) { d_order[++d_cited] = stem; d_text[stem] = text }
    d_lines[stem]++
    if (d_pull_request) d_pr[stem]++
    return
  }
  if (!(stem in by_stem)) { v(scan_path ":" number ": cites " text ", which is not a record"); return }
  if (scan_inside) return
  i = by_stem[stem]
  if (rstatus[i] == "superseded") message = "cites " text ", which is superseded by " superseders(i) "; cite the record that stands, or drop the reference"
  else if (rstatus[i] == "deprecated") message = "cites " text ", which is deprecated; drop the reference, or cite what replaced it"
  else return
  if (scan_path ~ ENVIRON["DOC_FILE"]) w(scan_path, number, message)
  else v(scan_path ":" number ": " message)
}
function found_number(text, number) {
  citations++
  if (scanning == "description") v("the description cites " text ", but records are named by timestamp, not number; cite the record'"'"'s ID, ADR-YYYYMMDDHHMM")
  else v(scan_path ":" number ": cites " text ", but records are named by timestamp, not number; cite the record'"'"'s ID, ADR-YYYYMMDDHHMM")
}
function check_citations(path,   line, number) {
  scanning = "file"; scan_path = path; scan_inside = in_records(path)
  number = 0
  while ((getline line < path) > 0) {
    sub(/\r$/, "", line)
    scan_citations(line, ++number)
  }
  close(path)
}
# The citations in a pull request description, comments and fenced code left out.
function check_description(path,   line, n, stem, i, k, count, items, known) {
  scanning = "description"; d_cited = 0; in_comment = 0; in_fence = 0
  while ((getline line < path) > 0) {
    sub(/\r$/, "", line)
    line = unfenced(line)
    d_pull_request = line ~ /(^|[^A-Za-z0-9_&\/])#[0-9]+/
    scan_citations(line, 0)
  }
  close(path)
  for (n = 1; n <= d_cited; n++) {
    stem = d_order[n]
    if (!(stem in by_stem)) {
      if (d_pr[stem] == d_lines[stem]) w("-", "-", "the description cites " d_text[stem] ", which is not a record here; the line names another pull request, which may hold it")
      else v("the description cites " d_text[stem] ", which is not a record")
      continue
    }
    i = by_stem[stem]
    if (rstatus[i] == "deprecated") w("-", "-", "the description cites " d_text[stem] ", which is deprecated")
    if (rstatus[i] != "superseded") continue
    known = 0
    count = split(rel[i, 1], items, " ")
    for (k = 1; k <= count; k++) if (items[k] in d_lines) known = 1
    if (!known) w("-", "-", "the description cites " d_text[stem] ", which is superseded by " superseders(i) "; cite the record that stands")
  }
  print "D\t" d_cited
}
function check_unread_folders(   path, folder, name, count, dirs, i, reported) {
  count = split(ENVIRON["ALL_DIRS"], dirs, "\n")
  for (i = 1; i <= count; i++) reported[dirs[i]] = 1
  while ((getline path < ENVIRON["FILES"]) > 0) {
    folder = dir_of(path); name = path
    sub(/^.*\//, "", name)
    if (folder in reported) continue
    if (folder ~ /(^|\/)(adr|adrs|decisions)$/ && valid_record_name(name)) {
      reported[folder] = 1
      v(folder ": holds records the check does not read; add it to ADR_DIRS in " ENVIRON["SCRIPT"])
    }
  }
  close(ENVIRON["FILES"])
}
# A backticked span that names a file in the repository, by its first folder.
function repo_path(code,   first) {
  sub(/(:[0-9]+(-[0-9]+)?|#.*)$/, "", code)
  sub(/\/+$/, "", code)
  if (!index(code, "/") || code ~ /[ \t*<>{}$~]|:\/\/|YYYY|NNNN|\.\.\./ || code ~ /^[.\/-]/ || index(code, "…")) return ""
  first = code; sub(/\/.*$/, "", first)
  return index("\n" ENVIRON["TOP_DIRS"] "\n", "\n" first "\n") ? code : ""
}
# Prints a P line for each path the Decision section of an accepted record
# names: the record, the line, the span, where it may live, and whether a
# record that revises this one already names it.
function decision_paths(i,   line, number, section, rest, span, path, app, fixes, k, n, count, items, j, base) {
  if (rstatus[i] != "accepted") return
  fixes = ""
  for (n = 1; n <= rnotes[i]; n++) fixes = fixes rnote[i, n] "\n"
  for (k = 2; k <= 3; k++) {
    count = split(rel[i, k], items, " ")
    for (n = 1; n <= count; n++) if (items[n] in by_stem) fixes = fixes rcontext[by_stem[items[n]]]
  }
  app = dir_of(dir_of(rdir[i]))
  section = ""; number = 0; in_fence = 0; in_comment = 0
  while ((getline line < rpath[i]) > 0) {
    sub(/\r$/, "", line)
    number++
    if (substr(line, 1, 3) == "## ") section = trim(substr(line, 4))
    line = unfenced(line)
    if (section != "Decision") continue
    rest = line
    while (match(rest, /`[^`]+`/)) {
      span = trim(substr(rest, RSTART + 1, RLENGTH - 2))
      rest = substr(rest, RSTART + RLENGTH)
      path = repo_path(span)
      if (path == "") continue
      base = path; sub(/^.*\//, "", base)
      print "P\t" rpath[i] "\t" number "\t" rstem[i] "\t" span "\t" path "\t" (app == "." ? "-" : app "/" path) "\t" (index(fixes, base) ? 1 : 0)
    }
  }
  close(rpath[i])
}
BEGIN {
  records = load_records()
  dir_count = split(ENVIRON["EXISTING_DIRS"], dirs, "\n")
  while (dir_count > 0 && dirs[dir_count] == "") dir_count--
  FIRST = ENVIRON["FIRST_DIR"]
  has_first = 0
  for (d = 1; d <= dir_count; d++) if (dirs[d] == FIRST) has_first = 1
  if (ENVIRON["MODE"] == "migrate") {
    for (i = 1; i <= records; i++) migrate(i, ENVIRON["WORK"] "/migrated." i)
    exit
  }
  if (ENVIRON["MODE"] == "fix") {
    for (d = 1; d <= dir_count; d++) fix_readme(dirs[d], ENVIRON["WORK"] "/readme." d)
    if (has_first) fix_standing(ENVIRON["WORK"] "/standing")
    exit
  }
  print "R\t" records
  check_records()
  for (d = 1; d <= dir_count; d++) check_readme(dirs[d])
  if (has_first) check_standing()
  check_unread_folders()
  while ((getline path < ENVIRON["DOCUMENTS"]) > 0) extract_links(path)
  citations = 0
  while ((getline path < ENVIRON["CANDIDATES"]) > 0) check_citations(path)
  print "C\t" citations
  for (i = 1; i <= records; i++) decision_paths(i)
  if (ENVIRON["BODY"] != "") check_description(ENVIRON["BODY"])
}
'

# Compares each merged record (as of the base) with the working tree, and
# prints a violation for each way it broke immutability. PAIRS lists
# "<record>\t<its copy at the base>".
HISTORY_AWK='
function allowed(from, to) {
  if (from == "proposed") return to ~ /^(proposed|accepted|rejected)$/
  if (from == "accepted") return to ~ /^(accepted|deprecated|superseded)$/
  if (from == "deprecated") return to ~ /^(deprecated|superseded)$/
  return to == from
}
function onward(from) {
  if (from == "proposed") return "from Proposed it goes to Accepted or Rejected"
  if (from == "accepted") return "from Accepted it goes to Deprecated or Superseded"
  if (from == "deprecated") return "from Deprecated it goes to Superseded"
  return capital(from) " is final"
}
function base_exists(path,   line, folder) {
  if (!base_loaded) {
    while ((getline line < ENVIRON["BASE_FILES"]) > 0) {
      base_file[line] = 1
      folder = line
      while (sub(/\/[^\/]*$/, "", folder)) base_dir[folder] = 1
    }
    close(ENVIRON["BASE_FILES"])
    base_loaded = 1
  }
  return path in base_file || path in base_dir
}
# A note whose relative link pointed at nothing on the base may be corrected.
function dead_at_base(note, folder,   rest, target, file, at) {
  rest = note
  while (match(rest, /\]\([ \t]*[^) \t]+/)) {
    target = substr(rest, RSTART, RLENGTH)
    rest = substr(rest, RSTART + RLENGTH)
    sub(/^\]\([ \t]*/, "", target)
    if (target ~ /^[A-Za-z][A-Za-z0-9+.-]*:/ || substr(target, 1, 2) == "//") continue
    file = target
    if ((at = index(file, "#")) > 0) file = substr(file, 1, at - 1)
    if (file == "") continue
    file = substr(file, 1, 1) == "/" ? normal_path(file) : normal_path(folder "/" file)
    if (file == "" || !base_exists(file)) return 1
  }
  return 0
}
function marks(path, side,   k, n) {
  parse_record(path)
  status[side] = R_fm ? R_status : R_legacy
  for (k = 1; k <= KEYS; k++) rels[side, k] = R_fm ? R_rel[KEY[k]] : (k == 1 ? R_legacy_by : "")
  notes[side] = R_notes
  for (n = 1; n <= R_notes; n++) note[side, n] = R_note[n]
}
function check(path, before,   k, n, m, count, items, stem, naming, fixable, kept, folder) {
  if (decision_text(before) != decision_text(path))
    print path ": a merged record changes only in its frontmatter and the \"> ...\" notes under its title; write a new record instead"
  marks(before, "b"); marks(path, "a")
  if (status["b"] != "" && status["a"] != "" && !allowed(status["b"], status["a"]))
    print path ": a merged record does not go from " capital(status["b"]) " to " capital(status["a"]) "; " onward(status["b"])
  folder = path; sub(/\/[^\/]*$/, "", folder)
  split("", correctable)
  for (n = 1; n <= notes["b"]; n++) correctable[n] = index(note["b", n], "](") && dead_at_base(note["b", n], folder)
  for (k = 1; k <= KEYS; k++) {
    count = split(rels["b", k], items, " ")
    for (m = 1; m <= count; m++) {
      stem = items[m]
      if (index(" " rels["a", k] " ", " " stem " ")) continue
      naming = 0; fixable = 1
      for (n = 1; n <= notes["b"]; n++) if (index(note["b", n], stem)) { naming++; if (!correctable[n]) fixable = 0 }
      if (naming && fixable) continue
      print path ": a merged record keeps its " KEY[k] " " stem
    }
  }
  for (n = 1; n <= notes["b"]; n++) {
    if (correctable[n]) continue
    kept = 0
    for (m = 1; m <= notes["a"]; m++) if (note["a", m] == note["b", n]) kept = 1
    if (!kept) print path ": a merged record keeps every note under its title as written (\"" note["b", n] "\")"
  }
}
BEGIN {
  while ((getline pair < ENVIRON["PAIRS"]) > 0) {
    split(pair, part, "\t")
    check(part[1], part[2])
  }
}
'

WORDS_AWK='
BEGIN {
  count = split(decision_text(ENVIRON["RECORD"]), lines, "\n")
  in_comment = 0; words = 0
  for (i = 1; i <= count; i++) words += split(uncomment(lines[i]), parts)
  print words
}
'

NEW_AWK='
BEGIN {
  while ((getline line < ENVIRON["TEMPLATE"]) > 0) {
    sub(/\r$/, "", line)
    if (!done && line ~ /^# /) { line = "# " ENVIRON["TITLE"]; done = 1 }
    print line
  }
}
'

run_awk() { awk "$AWK_LIB$1"; }

valid_name() {
  local pattern='^[0-9]{4}([0-9]{2})([0-9]{2})([0-9]{2})([0-9]{2})-[a-z0-9]+(-[a-z0-9]+)*\.md$'
  [[ $1 =~ $pattern ]] || return 1
  local month=$((10#${BASH_REMATCH[1]})) day=$((10#${BASH_REMATCH[2]}))
  local hour=$((10#${BASH_REMATCH[3]})) minute=$((10#${BASH_REMATCH[4]}))
  ((month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour <= 23 && minute <= 59))
}

in_records() {
  local dir
  for dir in "${ADR_DIRS[@]}"; do
    case $1 in "$dir"/*) return 0 ;; esac
  done
  return 1
}

joined_dirs() { printf '%s\n' "${ADR_DIRS[@]}"; }

existing_dirs() {
  local dir
  for dir in "${ADR_DIRS[@]}"; do
    if [ -d "$dir" ]; then printf '%s\n' "$dir"; fi
  done
}

# Lists the records into $work/records as "<dir>\t<file>", and reports the
# folders and file names that are not records.
list_records() {
  local dir path file count
  : >"$work/records"
  shopt -s nullglob dotglob
  for dir in "${ADR_DIRS[@]}"; do
    if [ ! -d "$dir" ]; then
      violation "$dir: is in ADR_DIRS but does not exist"
      continue
    fi
    if [ "$dir" != "${ADR_DIRS[0]}" ] && [ -f "$dir/INDEX.md" ]; then
      violation "$dir/INDEX.md: the decisions in effect from every folder are listed in ${ADR_DIRS[0]}/INDEX.md; delete this one"
    fi
    count=0
    for path in "$dir"/*.md; do
      [ -f "$path" ] || continue
      file=${path##*/}
      case $file in README.md | INDEX.md | template.md) continue ;; esac
      if ! valid_name "$file"; then
        violation "$path: a record is named YYYYMMDDHHMM-<decision-slug>.md"
        continue
      fi
      if [ "${#file}" -gt "$MAX_FILE_NAME" ]; then
        violation "$path: the file name has ${#file} characters, over the $MAX_FILE_NAME an encrypted home folder holds"
      fi
      printf '%s\t%s\n' "$dir" "$file" >>"$work/records"
      count=$((count + 1))
    done
    if [ "$count" -eq 0 ]; then
      violation "$dir: holds no records; the check would pass on nothing"
    fi
  done
  shopt -u nullglob dotglob
}

in_git() { git rev-parse --is-inside-work-tree >/dev/null 2>&1; }

# Tracked and untracked-but-not-ignored files, or every file outside git.
list_files() {
  {
    if in_git; then
      git ls-files -z --cached --others --exclude-standard | tr '\0' '\n'
    else
      find . -type f | sed 's|^\./||'
    fi
  } | sort -u | { grep -Ev "$SKIPPED_DIRECTORY" || true; } | { grep -Ev "$SKIPPED_FILE" || true; } |
    while IFS= read -r path; do
      if [ -f "$path" ]; then printf '%s\n' "$path"; fi
    done
}

# Text files no larger than LARGEST_SCANNED_FILE that may cite a record.
list_candidates() {
  [ -s "$work/files" ] || return 0
  { tr '\n' '\0' <"$work/files" | xargs -0 grep -lIE "$CITATION_CANDIDATE" -- 2>/dev/null || true; } |
    while IFS= read -r path; do
      local size
      size=$(wc -c <"$path")
      if [ $((size)) -le "$LARGEST_SCANNED_FILE" ]; then printf '%s\n' "$path"; fi
    done
}

list_documents() {
  cut -f1,2 "$work/records" | tr '\t' '/'
  local dir
  while IFS= read -r dir; do
    if [ -f "$dir/README.md" ]; then printf '%s\n' "$dir/README.md"; fi
    if [ -f "$dir/INDEX.md" ]; then printf '%s\n' "$dir/INDEX.md"; fi
  done < <(existing_dirs)
  { grep -E "$GUIDE" "$work/files" || true; } | while IFS= read -r path; do
    if ! in_records "$path"; then printf '%s\n' "$path"; fi
  done
}

# The repository's top-level folders, now and at the base: a span in a
# record names a path when it starts with one of them.
top_dirs() {
  {
    find . -mindepth 1 -maxdepth 1 -type d ! -name .git | sed 's|^\./||'
    if [ -n "$merge_base" ]; then git ls-tree -d --name-only "$merge_base"; fi
  } | sort -u
}

check_awk() {
  RECORDS="$work/records" FILES="$work/files" DOCUMENTS="$work/documents" CANDIDATES="$work/candidates" \
    ALL_DIRS="$(joined_dirs)" EXISTING_DIRS="$(existing_dirs)" FIRST_DIR="${ADR_DIRS[0]}" WORK="$work" MODE="$1" \
    FIX_HINT="$fix_hint" SCRIPT="$script" DOC_FILE="$DOC_FILE" TOP_DIRS="${top_dir_list-}" BODY="${body_file-}" \
    run_awk "$CHECK_AWK"
}

# Runs the awk program in MODE fix or migrate, and copies each file it wrote
# over the original.
rewrite() {
  list_records
  : >"$work/files"
  : >"$work/documents"
  : >"$work/candidates"
  local kind path out
  check_awk "$1" | while IFS=$'\t' read -r kind path out; do
    case $kind in
      F) cat "$out" >"$path" ;;
      M) printf 'adr: %s: its status is not one --migrate reads; convert it by hand\n' "$path" >&2 ;;
    esac
  done
  # Fixing is not checking: what list_records reported, check reports again.
  : >"$work/violations"
}

fix() { rewrite fix; }

records=0
links=0
citations=0
cited=''
merge_base=''
body_file=''

check() {
  : >"$work/paths"
  list_records
  list_files >"$work/files"
  list_documents >"$work/documents"
  list_candidates >"$work/candidates"
  top_dir_list=$(top_dirs)
  check_awk check >"$work/out"
  local kind a b c d e f g candidate
  while IFS=$'\t' read -r kind a b c d e f g; do
    case $kind in
      R) records=$a ;;
      C) citations=$a ;;
      D) cited=$a ;;
      V) violation "$a" ;;
      W) warning "$a" "$b" "$c" ;;
      L)
        links=$((links + 1))
        case $c in
          /*) candidate=$root$c ;;
          *) candidate=$(dirname "$a")/$c ;;
        esac
        if [ ! -e "$candidate" ]; then violation "$a: links to $b, which does not exist"; fi
        ;;
      P)
        if [ -e "$e" ] || { [ "$f" != - ] && [ -e "$f" ]; }; then continue; fi
        if [ "$g" = 1 ]; then continue; fi
        printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$a" "$b" "$c" "$d" "$e" "$f" >>"$work/paths"
        ;;
    esac
  done <"$work/out"
}

# Merged records the branch changed, or records it added.
touched() {
  [ -n "$merge_base" ] || return 0
  grep -qxF "$1" "$work/merged" || return 0
  ! git diff --quiet "$merge_base" -- "$1"
}

# A dead path in an accepted record warns. With --base, only the ones in a
# record the branch touches, or that the branch removed.
report_paths() {
  local total=0 shown=0 path line stem span first second
  while IFS=$'\t' read -r path line stem span first second; do
    total=$((total + 1))
    if [ -n "$merge_base" ] && ! touched "$path" &&
      ! git cat-file -e "$merge_base:$first" 2>/dev/null &&
      { [ "$second" = - ] || ! git cat-file -e "$merge_base:$second" 2>/dev/null; }; then
      continue
    fi
    shown=$((shown + 1))
    warning "$path" "$line" "$stem names \`$span\`, which does not exist; a merged record is not edited, so the fix is a record that revises it (revised_by)"
  done <"$work/paths"
  if [ -n "$merge_base" ] && [ "$total" -gt 0 ]; then
    printf 'adr: showing %s of %s dead path(s) in records: those in a record the branch changes, or that it removed; run without --base for all\n' "$shown" "$total"
  fi
}

# Sets merge_base to where the branch left the base, or reports why it can't.
resolve_base() {
  local base=$1
  if [ -z "$base" ] || ! git rev-parse --verify --quiet "$base^{commit}" >/dev/null 2>&1; then
    violation "--base $base: not a commit in this clone; fetch it, or run without --base"
    return 1
  fi
  if ! merge_base=$(git merge-base "$base" HEAD 2>/dev/null) || [ -z "$merge_base" ]; then
    merge_base=''
    violation "--base $base shares no history with HEAD in this clone; fetch the missing history (git fetch --unshallow), or pick another base"
    return 1
  fi
}

check_history() {
  local path file dir words n=0
  : >"$work/pairs"
  git ls-tree -r --name-only "$merge_base" >"$work/base-files"
  mkdir -p "$work/before"
  while IFS= read -r path; do
    if [ ! -e "$path" ]; then
      violation "$path: a merged record is never deleted or renamed; supersede it with a new record"
      continue
    fi
    n=$((n + 1))
    git show "$merge_base:$path" >"$work/before/$n"
    printf '%s\t%s\n' "$path" "$work/before/$n" >>"$work/pairs"
  done <"$work/merged"
  PAIRS="$work/pairs" BASE_FILES="$work/base-files" run_awk "$HISTORY_AWK" >>"$work/violations"
  shopt -s nullglob dotglob
  while IFS= read -r dir; do
    for path in "$dir"/*; do
      file=${path##*/}
      valid_name "$file" || continue
      if grep -qxF "$path" "$work/merged"; then continue; fi
      words=$(RECORD="$path" run_awk "$WORDS_AWK")
      if [ "$words" -gt "$WORD_LIMIT" ]; then
        warning "$path" - "$words words, over $WORD_LIMIT; one decision per record, and what the change did goes in the pull request"
      fi
    done
  done < <(existing_dirs)
  shopt -u nullglob dotglob
}

list_merged() {
  : >"$work/merged"
  [ -n "$merge_base" ] || return 0
  local path dir
  git ls-tree -r -z --name-only "$merge_base" -- "${ADR_DIRS[@]}" | tr '\0' '\n' | sort |
    while IFS= read -r path; do
      for dir in "${ADR_DIRS[@]}"; do
        if [ "${path%/*}" = "$dir" ] && valid_name "${path##*/}"; then printf '%s\n' "$path"; fi
      done
    done >"$work/merged"
}

slug_of() {
  local ascii
  # macOS iconv transliterates and still exits 1, so keep whatever it printed.
  ascii=$(printf '%s' "$1" | LC_ALL=C.UTF-8 iconv -f UTF-8 -t ASCII//TRANSLIT 2>/dev/null || true)
  if [ -z "$ascii" ]; then ascii=$1; fi
  # Slugs are ASCII by design; iconv already folded accents.
  # shellcheck disable=SC2018,SC2019
  printf '%s' "$ascii" | tr -d "'\"^~\`" | tr 'A-Z' 'a-z' |
    sed -e 's/[^a-z0-9][^a-z0-9]*/-/g' -e 's/^-*//' -e 's/-*$//'
}

# Cuts a slug at a hyphen so the file name fits MAX_FILE_NAME.
slug_that_fits() {
  local slug=$1 room=$((MAX_FILE_NAME - 16))
  if [ "${#slug}" -le "$room" ]; then
    printf '%s' "$slug"
    return
  fi
  slug=${slug:0:$((room + 1))}
  printf '%s' "${slug%-*}"
}

fail() {
  printf 'adr: %s\n' "$1" >&2
  exit 1
}

create() {
  local dir=${ADR_DIRS[0]} picked=0 title='' word
  local argc=$#
  while [ $# -gt 0 ]; do
    case $1 in
      --dir)
        dir=${2-}
        picked=1
        if [ $# -gt 1 ]; then shift; fi
        ;;
      *) title="$title${title:+ }$1" ;;
    esac
    shift
  done
  title=$(printf '%s' "$title" | sed -e 's/^[[:blank:]]*//' -e 's/[[:blank:]]*$//')
  if [ -z "$title" ]; then
    printf 'usage: %s new [--dir <folder>] "<decision title>"\n\nfolders: %s\n' "$script" "$(joined_dirs | paste -sd, - | sed 's/,/, /g')"
    if [ "$argc" -gt 0 ]; then exit 1; fi
    exit 0
  fi
  if [ "$picked" -eq 0 ] && [ "${#ADR_DIRS[@]}" -gt 1 ]; then
    fail "pick a folder with --dir: $(joined_dirs | paste -sd, - | sed 's/,/, /g')"
  fi
  local in_list=0
  for word in "${ADR_DIRS[@]}"; do
    if [ "$word" = "$dir" ]; then in_list=1; fi
  done
  if [ "$in_list" -eq 0 ]; then
    fail "$dir is not in ADR_DIRS ($(joined_dirs | paste -sd, - | sed 's/,/, /g'))"
  fi
  local slug
  slug=$(slug_that_fits "$(slug_of "$title")")
  if [ -z "$slug" ]; then fail 'the title has no letters or digits to name the file'; fi
  local template="$dir/template.md"
  if [ ! -f "$template" ]; then template="${ADR_DIRS[0]}/template.md"; fi
  if [ ! -f "$template" ]; then fail "$template is missing"; fi
  if ! grep -q '^# ' "$template"; then fail "$template has no \"# \" heading to fill"; fi
  local path
  path="$dir/$(date +%Y%m%d%H%M)-$slug.md"
  if [ -e "$path" ]; then fail "$path already exists"; fi
  TEMPLATE="$template" TITLE="$title" run_awk "$NEW_AWK" >"$path"
  fix
  local name=${path##*/}
  printf 'adr: created ADR-%s at %s; fill in Context, Decision and Consequences\n' "${name%%-*}" "$path"
}

print_warning() {
  local path=$1 line=$2 message=$3
  if [ "${GITHUB_ACTIONS-}" = true ]; then
    if [ "$path" = - ]; then
      printf '::warning::%s\n' "$message" >&2
    elif [ "$line" = - ]; then
      printf '::warning file=%s::%s\n' "$path" "$message" >&2
    else
      printf '::warning file=%s,line=%s::%s\n' "$path" "$line" "$message" >&2
    fi
  elif [ "$path" = - ]; then
    printf '  ! %s\n' "$message" >&2
  elif [ "$line" = - ]; then
    printf '  ! %s: %s\n' "$path" "$message" >&2
  else
    printf '  ! %s:%s: %s\n' "$path" "$line" "$message" >&2
  fi
}

main() {
  if [ "${1-}" = new ]; then
    shift
    create "$@"
    return
  fi
  local fix_first=0 migrate_first=0 history=0 base='' body_given=0
  while [ $# -gt 0 ]; do
    case $1 in
      --fix) fix_first=1 ;;
      --migrate) migrate_first=1 ;;
      --base)
        history=1
        base=${2-}
        if [ $# -gt 1 ]; then shift; fi
        ;;
      --body-file)
        body_given=1
        body_file=${2-}
        if [ $# -gt 1 ]; then shift; fi
        ;;
    esac
    shift
  done
  if [ "$body_given" -eq 1 ] && [ ! -f "$body_file" ]; then fail "--body-file $body_file: no such file"; fi
  if [ "$body_given" -eq 0 ] && [ -n "${PR_BODY-}" ]; then
    body_file="$work/body"
    printf '%s\n' "$PR_BODY" >"$body_file"
  fi
  if [ "$migrate_first" -eq 1 ]; then rewrite migrate; fi
  if [ "$fix_first" -eq 1 ] || [ "$migrate_first" -eq 1 ]; then fix; fi
  local base_ok=0
  if [ "$history" -eq 1 ] && resolve_base "$base"; then base_ok=1; fi
  list_merged
  check
  printf 'adr: %s records in %s folder(s), %s links, %s citations\n' "$records" "${#ADR_DIRS[@]}" "$links" "$citations"
  if [ -n "$body_file" ]; then
    printf 'adr: the description cites %s record(s)\n' "${cited:-0}"
  elif [ "$history" -eq 1 ]; then
    printf 'adr: no description given (PR_BODY or --body-file), so its citations were not checked\n'
  fi
  if [ "$base_ok" -eq 1 ]; then check_history; fi
  report_paths
  local path line message
  while IFS=$'\t' read -r path line message; do
    print_warning "$path" "$line" "$message"
  done <"$work/warnings"
  local count
  count=$(wc -l <"$work/violations")
  count=$((count))
  if [ "$count" -gt 0 ]; then
    sed 's/^/  ✗ /' "$work/violations" >&2
    printf 'adr: %s violation(s)\n' "$count" >&2
    exit 1
  fi
}

main "$@"
