import { DatabaseService } from "../services/database.js";
import type { Resource } from "@modelcontextprotocol/sdk/types.js";
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { version } = require('../../package.json');

type ResourceHandler = (db: DatabaseService) => Promise<{
  contents: Array<{
    uri: string;
    mimeType: string;
    text: string;
  }>;
}>;

export const resource: Resource & { type: string; handler: ResourceHandler } = {
  uri: "steampipe://status",
  name: "status",
  type: "status",
  description: "Get the current status of the Steampipe connection",
  handler: async (db: DatabaseService) => {
    // Get the current config, with its passwords masked, and connection state
    const connectionString = db.redactedConnectionString;
    const isConnected = db.isConnected;

    return {
      contents: [{
        uri: "steampipe://status",
        mimeType: "application/json",
        text: JSON.stringify({
          version,
          connection_string: connectionString,
          status: isConnected ? "connected" : "disconnected"
        })
      }]
    };
  }
};