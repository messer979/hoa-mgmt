# Extract `COPY public.<table> ... FROM stdin;` blocks for the HOA tables from
# a pg_dumpall / pg_dump plain-SQL stream. Everything else (roles, auth.*,
# storage.*, other schemas/apps, other databases) is discarded unread.
#
# Variables (-v):
#   db      database section to read from (pg_dumpall "-- Database "x" dump")
#   tables  space-separated HOA table names
#   outdir  where <table>.copy files and summary.tsv are written
#
# summary.tsv: table <TAB> blocks_found <TAB> data_rows
# dbs.txt:     database sections seen (names only)

BEGIN {
  n = split(tables, T, " ")
  for (i = 1; i <= n; i++) want[T[i]] = 1
  curdb = ""; sawdb = 0; incopy = 0; out = ""
}

# Inside a COPY block: pass through (or discard) until the terminator. This
# is checked first so row data can never be mistaken for SQL.
incopy {
  if ($0 == "\\.") {
    if (out != "") { print $0 > out; close(out) }
    incopy = 0; out = ""; tbl = ""
  } else if (out != "") {
    print $0 > out
    rows[tbl]++
  }
  next
}

/^-- Database "[^"]+" dump/ {
  s = $0; sub(/^-- Database "/, "", s); sub(/" dump.*$/, "", s)
  curdb = s; sawdb = 1; dbs[s] = 1
  next
}

/^\\connect / {
  s = $0
  if (match(s, /dbname='[^']+'/)) {
    s = substr(s, RSTART + 8, RLENGTH - 9)
  } else {
    sub(/^\\connect +/, "", s); sub(/ .*$/, "", s); gsub(/"/, "", s)
  }
  curdb = s; sawdb = 1; dbs[s] = 1
  next
}

/^COPY .* FROM stdin;$/ {
  incopy = 1; out = ""; tbl = ""
  if (sawdb && curdb != db) next
  name = $2
  gsub(/"/, "", name)
  if (name !~ /^public\./) next
  sub(/^public\./, "", name)
  if (!(name in want)) next
  blocks[name]++
  tbl = name
  out = outdir "/" name (blocks[name] > 1 ? ".dup" blocks[name] : "") ".copy"
  print $0 > out
  next
}

END {
  for (i = 1; i <= n; i++) {
    t = T[i]
    printf "%s\t%d\t%d\n", t, blocks[t] + 0, rows[t] + 0 > (outdir "/summary.tsv")
  }
  for (d in dbs) print d > (outdir "/dbs.txt")
  if (incopy) { print "unterminated COPY block (truncated dump?)" > "/dev/stderr"; exit 3 }
}
