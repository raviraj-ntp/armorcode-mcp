#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ArmorCodeClient } from "./client.js";
import { loadConfig } from "./config.js";
import { registerArmorCodeTools } from "./tools/registerTools.js";

const config = loadConfig();
const client = new ArmorCodeClient(config);

const server = new McpServer({
  name: "armorcode-mcp",
  version: "1.0.0",
});

registerArmorCodeTools(server, client);

const transport = new StdioServerTransport();
await server.connect(transport);
