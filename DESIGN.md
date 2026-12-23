---
version: alpha
name: PermitLedger
description: "Normalized US municipal building permits & active-project lead API, MCP server, and Apify Actor. Machine-readable endpoints, llms.txt, and OpenAPI docs come first."
colors:
  primary: "#0B4F3F"
  ink: "#16191D"
  surface: "#F6F5F1"
  on-primary: "#FFFFFF"
  outline: "#5F666E"
typography:
  headline-lg:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: 32px
    fontWeight: 600
    lineHeight: 1.2
  body-md:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  label-md:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.4
  code:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: 4px
  md: 6px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    borderRadius: "{rounded.md}"
---

# PermitLedger Design Notes

- **Brand-only identity:** PermitLedger (no personal names or parent-company mentions on public surfaces).
- **Agent-first hierarchy:** `/llms.txt`, `/openapi.json`, `/mcp`, and `/v1/permits` are linked above the fold alongside working `curl` and MCP snippets.
- **High-contrast light palette:** Deep forest green (`#0B4F3F`) primary on warm stone (`#F6F5F1`) surface with dark slate (`#16191D`) ink (WCAG AA > 7:1).
