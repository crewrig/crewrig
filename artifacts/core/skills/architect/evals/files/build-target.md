# Ticket: bring the documentation build under 4 minutes

The documentation build blocks every release. Target: at most 240 seconds, median of five runs.

Measured on the release machine, median of five runs: 410 seconds in total.

What we know about possible levers:

- Image conversion runs again for unchanged images. A profile of the five runs shows 120 seconds spent on unchanged images.
- Link checking runs one page at a time. A trial with eight workers, five runs, took 70 seconds less.
- Someone on the team thinks that a newer version of the site generator would save about 60 seconds. Nobody has tried it.
- Minifying the search index twice was removed in a trial branch: 5 seconds less, five runs.

The work is done by one person, one lever at a time, and the levers do not overlap.
