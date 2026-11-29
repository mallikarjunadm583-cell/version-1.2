import type { AppType, ConnectedApp } from "./types";
import { httpRequest, MAX_RESULT, clip, slug, str, untrusted, type ToolDef } from "./toolkit";

export interface Field {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  help?: string;
  multiline?: boolean;
  options?: string[];
}

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  color: string;
  type?: AppType;
  /** Honest reason a connection cannot be made from a browser-only app. */
  unavailable?: string;
  fields?: Field[];
  steps?: string;
}

const OAUTH = "Needs a server with OAuth";

export const CATALOG: CatalogEntry[] = [
  { id: "gmail", name: "Gmail", description: "Find email and stay on top of replies.", category: "Google", color: "#ea4335", unavailable: OAUTH },
  { id: "gcal", name: "Google Calendar", description: "Plan your time and follow meeting changes.", category: "Google", color: "#4285f4", unavailable: OAUTH },
  { id: "gdrive", name: "Google Drive", description: "Find files and keep documents within reach.", category: "Google", color: "#fbbc04", unavailable: OAUTH },
  { id: "gsheets", name: "Google Sheets", description: "Read and update your spreadsheets.", category: "Google", color: "#0f9d58", unavailable: OAUTH },
  { id: "gdocs", name: "Google Docs", description: "Work with your notes and documents.", category: "Google", color: "#4285f4", unavailable: OAUTH },
  {
    id: "slack",
    name: "Slack",
    description: "Post messages to a channel through an incoming webhook.",
    category: "Communication",
    color: "#611f69",
    type: "slack",
    steps: "Create an Incoming Webhook in your Slack app settings and paste its URL. Browsers can't read Slack's reply, so a send is reported as 'may have run'.",
    fields: [
      { key: "label", label: "Name", placeholder: "Team channel", required: true },
      { key: "webhookUrl", label: "Webhook URL", placeholder: "https://hooks.slack.com/services/…", secret: true, required: true },
    ],
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search the pages and databases your integration can see.",
    category: "Productivity",
    color: "#000000",
    type: "notion",
    steps: "Create an internal integration, share pages with it, and paste its token. Notion's API does not allow browser requests, so turn on the CORS proxy in Settings → Privacy & data.",
    fields: [
      { key: "label", label: "Name", placeholder: "Workspace", required: true },
      { key: "token", label: "Integration token", placeholder: "ntn_… or secret_…", secret: true, required: true },
      { key: "version", label: "Notion-Version", placeholder: "2026-03-11", help: "Leave empty for 2026-03-11." },
    ],
  },
  {
    id: "linear",
    name: "Linear",
    description: "Find and create issues in your Linear workspace.",
    category: "Developer",
    color: "#5e6ad2",
    type: "linear",
    steps: "Create a personal API key in Linear → Settings → Security & access and paste it.",
    fields: [
      { key: "label", label: "Name", placeholder: "Linear", required: true },
      { key: "apiKey", label: "Personal API key", placeholder: "lin_api_…", secret: true, required: true },
    ],
  },
  {
    id: "n8n",
    name: "n8n",
    description: "Run an n8n workflow through its Webhook trigger.",
    category: "Automation",
    color: "#ea4b71",
    type: "n8n",
    steps:
      "Add a Webhook node to your workflow, copy its Production URL, and set 'Allowed Origins (CORS)' on the node to this site's origin. Describe what the workflow does so the assistant knows when to call it.",
    fields: [
      { key: "label", label: "Workflow name", placeholder: "Create invoice", required: true },
      { key: "description", label: "What does it do?", placeholder: "Creates an invoice. Needs customer, amount, currency.", required: true, multiline: true },
      { key: "url", label: "Webhook URL", placeholder: "https://n8n.example.com/webhook/…", required: true },
      { key: "method", label: "Method", options: ["POST", "GET", "PUT", "PATCH", "DELETE"] },
      { key: "headerName", label: "Auth header name", placeholder: "X-API-Key" },
      { key: "headerValue", label: "Auth header value", secret: true, placeholder: "or {{vault:My key.password}}" },
    ],
  },
  { id: "outlook", name: "Outlook", description: "Read email and plan your calendar.", category: "Communication", color: "#0078d4", unavailable: OAUTH },
  {
    id: "http",
    name: "Custom HTTP tool",
    description: "Give the assistant any HTTP endpoint or API as a tool.",
    category: "Developer",
    color: "#64748b",
    type: "http",
    steps: "The assistant sends its arguments as query parameters (GET) or a JSON body. Anything that changes data asks for your approval.",
    fields: [
      { key: "label", label: "Tool name", placeholder: "Weather", required: true },
      { key: "description", label: "What does it do?", placeholder: "Returns the weather. Args: city.", required: true, multiline: true },
      { key: "url", label: "URL", placeholder: "https://api.example.com/v1/thing", required: true },
      { key: "method", label: "Method", options: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
      { key: "headerName", label: "Auth header name", placeholder: "Authorization" },
      { key: "headerValue", label: "Auth header value", secret: true, placeholder: "Bearer … or {{vault:My key.password}}" },
    ],
  },
];

export const CATEGORIES = Array.from(new Set(CATALOG.map((c) => c.category))).sort();

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const T = (description: string) => ({ type: "string", description });

function jsonOrText(text: string, source: string) {
  return untrusted(source, text);
}

function httpErr(status: number, text: string) {
  return `HTTP ${status}: ${clip(text, 500)}`;
}

export function toolsForApp(app: ConnectedApp): ToolDef[] {
  const prefix = `${app.type}_${slug(app.label)}`;
  const c = app.config;
  const label = app.label;

  switch (app.type) {
    case "n8n":
    case "http": {
      const method = (c.method || (app.type === "n8n" ? "POST" : "GET")).toUpperCase();
      const isRead = method === "GET" || method === "HEAD";
      const headers: Record<string, string> = {};
      if (c.headerName && c.headerValue) headers[c.headerName] = c.headerValue;
      return [
        {
          name: `${prefix}_${app.type === "n8n" ? "run" : "call"}`,
          label: `${label}`,
          description: `${c.description || label} (${method} ${app.type === "n8n" ? "n8n webhook" : "HTTP endpoint"}). Pass the request data in "data".`,
          parameters: obj({ data: { type: "object", description: isRead ? "Query parameters" : "JSON body", additionalProperties: true } }),
          write: (args) =>
            isRead
              ? null
              : {
                  title: `${label}: ${method}`,
                  question: `Run "${label}"? This sends a ${method} request that may change something.`,
                  details: [
                    { label: "Endpoint", value: c.url },
                    { label: "Data", value: JSON.stringify(args.data ?? {}, null, 2) },
                  ],
                },
          run: async (args, ctx) => {
            const data = (args.data && typeof args.data === "object" ? args.data : {}) as Record<string, unknown>;
            let url = c.url;
            let body: unknown;
            if (isRead) {
              const qs = Object.entries(data)
                .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`)
                .join("&");
              if (qs) url += (url.includes("?") ? "&" : "?") + qs;
            } else body = data;
            const r = await httpRequest(ctx, { url, method, headers, body });
            if (!r.ok) return httpErr(r.status, r.text);
            return `HTTP ${r.status}\n${jsonOrText(r.text || "(empty response)", label)}`;
          },
        },
      ];
    }
    case "slack":
      return [
        {
          name: `${prefix}_post_message`,
          label: `${label}`,
          description: `Post a message to the Slack channel "${label}" via incoming webhook.`,
          parameters: obj({ text: T("Message text (Slack mrkdwn)") }, ["text"]),
          write: (args) => ({
            title: `Slack: post to ${label}`,
            question: `Post this message to Slack (${label})?`,
            details: [{ label: "Message", value: String(args.text ?? "") }],
          }),
          run: async (args, ctx) => {
            const text = str(args.text, "text");
            // Slack webhooks send no CORS headers: use a simple no-cors request. The reply cannot be read.
            const r = await httpRequest(ctx, {
              url: c.webhookUrl,
              method: "POST",
              headers: { "Content-Type": "text/plain" },
              body: JSON.stringify({ text }),
              noCors: !ctx.settings.useProxy,
            });
            if (r.opaque) return "The request was sent, but browsers can't read Slack's reply. It may have posted: check the channel before sending again.";
            return r.ok ? `Posted (HTTP ${r.status}).` : httpErr(r.status, r.text);
          },
        },
      ];
    case "linear": {
      const gql = async (query: string, variables: Record<string, unknown>, ctx: Parameters<ToolDef["run"]>[1]) => {
        const r = await httpRequest(ctx, {
          url: "https://api.linear.app/graphql",
          method: "POST",
          headers: { Authorization: c.apiKey },
          body: { query, variables },
        });
        let j: { data?: unknown; errors?: { message: string }[] } = {};
        try {
          j = JSON.parse(r.text);
        } catch {
          /* handled below */
        }
        if (!r.ok || j.errors?.length) throw new Error(j.errors?.map((e) => e.message).join("; ") || httpErr(r.status, r.text));
        return j.data;
      };
      return [
        {
          name: `${prefix}_list_teams`,
          label: `${label}: teams`,
          description: `List the teams in the Linear workspace "${label}" (needed to create issues).`,
          parameters: obj({}),
          write: () => null,
          run: async (_a, ctx) => jsonOrText(JSON.stringify(await gql("query { teams { nodes { id key name } } }", {}, ctx)), "linear"),
        },
        {
          name: `${prefix}_search_issues`,
          label: `${label}: search issues`,
          description: `Search Linear issues by title in "${label}".`,
          parameters: obj({ query: T("Text to find in issue titles"), limit: { type: "number", description: "Max results (default 10, max 25)" } }, ["query"]),
          write: () => null,
          run: async (a, ctx) => {
            const first = Math.min(25, Math.max(1, Number(a.limit) || 10));
            const data = await gql(
              "query($q: String!, $first: Int!) { issues(first: $first, filter: { title: { containsIgnoreCase: $q } }) { nodes { identifier title url state { name } assignee { name } } } }",
              { q: str(a.query, "query"), first },
              ctx,
            );
            return jsonOrText(JSON.stringify(data), "linear");
          },
        },
        {
          name: `${prefix}_create_issue`,
          label: `${label}: create issue`,
          description: `Create a Linear issue in "${label}". Call ${prefix}_list_teams first to get a teamId.`,
          parameters: obj({ teamId: T("Team id from list_teams"), title: T("Issue title"), description: T("Markdown description") }, ["teamId", "title"]),
          write: (a) => ({
            title: `Linear: create issue`,
            question: `Create this issue in Linear (${label})?`,
            details: [
              { label: "Title", value: String(a.title ?? "") },
              { label: "Description", value: String(a.description ?? "") || "—" },
              { label: "Team id", value: String(a.teamId ?? "") },
            ],
          }),
          run: async (a, ctx) => {
            const data = await gql(
              "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier title url } } }",
              { input: { teamId: str(a.teamId, "teamId"), title: str(a.title, "title"), description: typeof a.description === "string" ? a.description : undefined } },
              ctx,
            );
            return JSON.stringify(data);
          },
        },
      ];
    }
    case "notion":
      return [
        {
          name: `${prefix}_search`,
          label: `${label}: search`,
          description: `Search Notion pages and data sources shared with the integration "${label}" by title.`,
          parameters: obj({ query: T("Title text to search for (empty lists recent items)") }),
          write: () => null,
          run: async (a, ctx) => {
            const r = await httpRequest(ctx, {
              url: "https://api.notion.com/v1/search",
              method: "POST",
              headers: { Authorization: `Bearer ${c.token}`, "Notion-Version": c.version || "2026-03-11" },
              body: { query: typeof a.query === "string" ? a.query : "", page_size: 10 },
            });
            if (!r.ok) return httpErr(r.status, r.text);
            return jsonOrText(r.text.slice(0, MAX_RESULT), "notion");
          },
        },
      ];
  }
}

