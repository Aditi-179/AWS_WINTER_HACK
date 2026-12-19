# Baithak architecture and seating flow

[Open both diagrams as a two-page PDF](Baithak-diagrams.pdf)

## Planner user flow

[View the rendered diagram](user-flow.svg) | [Edit the Mermaid source](user-flow.mmd)

The planner can inspect the same seating plan in 2D or 3D. Choose **Family & Relationships** to add a family, link two guests or set a family branch. The preview shows proposed changes. **Approve Plan** saves the next version in this browser. **Undo / Discard** drops the preview.

**Starting over clears the saved event.** Reset Demo and submitting Customize Hall both clear the browser copy before requesting a new plan.

```mermaid
flowchart TD
    accTitle: Baithak wedding planner user flow
    accDescr: The planner opens an event, explores the venue, requests changes and reviews verified proposals before saving them locally.

    Open([Open Baithak]) --> Saved{Saved event?}
    Saved -->|Yes| Restore[Restore the approved plan]
    Saved -->|No| Init[Generate initial seating]
    Init -->|Connection failed| Retry[Retry Connection]
    Retry --> Init
    Restore --> Hall
    Init -->|Ready| Hall["Inspect tables and guests in 2D or 3D"]
    Hall -->|Customize Hall or Reset Demo| Reset[Clear saved event and start fresh]
    Reset --> Fresh([Generate a new seating plan])
    Hall -->|Copilot| Message["Send a Hinglish request or pick an example"]
    Hall -->|Family & Relationships| Form["Add a family, edit a relationship or set side and branch"]
    Message --> Solve
    Form --> Solve{Seating result?}

    Solve -->|Verified plan| Preview["Preview guest moves, table assignments and scores"]
    Solve -->|Infeasible| Conflict[Review the seating conflict]
    Conflict -->|Trade-off available| Override[Choose an option and solve again]
    Override --> Solve
    Conflict -->|Revise request| Edit[Edit and resubmit]
    Solve -->|Error or failed verification| Error["Read the error and retry or revise"]
    Error --> Edit
    Edit --> Solve

    Preview -->|Undo / Discard| Keep[Keep the previous plan]
    Preview -->|Approve Plan| Save["Save the next version in this browser"]
    Keep --> Done([Continue planning])
    Save --> Summary[Review what changed]
    Summary --> Done

    classDef main fill:#203846,stroke:#203846,color:#ffffff
    classDef choice fill:#fff0ce,stroke:#a56921,color:#55360f
    classDef success fill:#ddf4ea,stroke:#167363,color:#114d43
    classDef issue fill:#ffede7,stroke:#b75540,color:#782e21
    class Open,Hall,Done,Fresh main
    class Saved,Solve choice
    class Preview,Save,Summary success
    class Conflict,Error,Retry issue
```

## System architecture

![Web app, browser storage, API Gateway, Step Functions, parser, solver and explainer](system-architecture.svg)

The [web client](../frontend/src/lib/eventStore.ts) restores the approved event from browser storage or requests an initial plan. The [AWS template](../backend/template.yaml) routes GET /init directly to the solver. POST /seating/solve starts the [synchronous Express workflow](../backend/infra/step_functions.asl.json). Structured edits bypass parsing. For free text, the parser tries Bedrock and falls back to regex. Infeasible results bypass the explainer.

[Local FastAPI](../backend/local_dev_server.py) exposes both HTTP routes and calls the solver directly. The diagram describes the configured AWS architecture and does not establish deployment status.

## Seating flow

![Roster validation, search strategies, relationship rules, verification, preview and approval](seating-flow.svg)

The [solver](../backend/solver_lambda/solver.py) applies required companion rules during construction, search and recovery. The [verifier](../backend/solver_lambda/verifier.py) checks them again. The [solver review](SOLVER_REVIEW.md) lists the relationship weights and explains how to enter them.

The planner can discard a proposal, revise constraints or approve a verified plan. Approval updates the event version and saves the roster and tables in the browser. Both venue views read the same assignments.
