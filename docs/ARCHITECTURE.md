---

### File 4: `docs/ARCHITECTURE.md`









```markdown
# ARCHITECTURE.md — V1 Serverless Architecture (With V2 Extension Points)

## 1. V1 Execution Flow
```text
Web App on AWS Amplify (React / Next.js)
   │ POST /seating/solve
   ▼
Amazon API Gateway (HTTP API)
   │ StartSyncExecution
   ▼
AWS Step Functions (Sync Express Workflow)
   ├── Choice: Is `structured_delta` null?
   │      ├── YES ──► [Lambda 1: parser_lambda] (Bedrock Haiku/Nova -> JSON + regex fallback)
   │      └── NO  ──► Bypass parser (Manual Fallback Form path)
   ▼
   ├── Task: [Lambda 2: solver_lambda] (Docker Container: Python 3.11 + Google OR-Tools)
   ▼
   └── Choice: status == "INFEASIBLE"?
          ├── YES ──► Return Infeasible + 2 Trade-off Options
          └── NO  ──► [Lambda 3: explainer_lambda] (verifier.py + diff + summary) -> 200 OK