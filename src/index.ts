#!/usr/bin/env node

/**
 * ------------------------------------------------------------------------------
 * Package : @raviraj87/armorcode-mcp
 * File    : index.ts
 * Purpose : MCP server bootstrap — ArmorCode API client and tool registry.
 *
 * Copyright (c) 2026 Ravi Raj
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * SPDX-License-Identifier: MIT
 * ------------------------------------------------------------------------------
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ArmorCodeClient } from "./client.js";
import { loadConfig } from "./config.js";
import { registerArmorCodeTools } from "./tools/registerTools.js";

const config = loadConfig();
const client = new ArmorCodeClient(config);

const server = new McpServer({
  name: "armorcode-mcp",
  version: "1.3.0",
});

registerArmorCodeTools(server, client);

const transport = new StdioServerTransport();
await server.connect(transport);
