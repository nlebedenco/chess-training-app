# Rules for this project

- **Stay inside the project folder.** 
  Read, run and reuse nothing outside the project folder unless explicitly instructed to. That covers code, tools and
  files from any other project on the machine, including opening them to check a fact. 

- **Project rules go in this file.** 
  A rule that applies to this project only is written here, not in Claude's memory.

-**Do not design tooling around specific inputs that will be processed only once.** 
  Define a general contract (for example a standard input format) and leave one-time conversions   outside the codebase.
  
  How to apply: When shown example files, treat them as evidence for what the general format must allow, not as a spec 
  to build an adapter for. A converter earns a place in the project only if it will be used repeatedly.

- **American spelling.**
  Write American English everywhere: the app's text, code, comments, documents and commit messages ("color", not
  "colour"; "canceled", not "cancelled"), unless explicitly told otherwise.
