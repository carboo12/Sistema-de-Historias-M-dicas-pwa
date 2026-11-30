import { GoogleAuth } from 'google-auth-library';
import fs from 'fs';
import path from 'path';

async function waitForOperation(client, opName, label) {
  const opUrl = 'https://firebasedataconnect.googleapis.com/v1/' + opName;
  console.log(`[Deploy] Waiting for ${label} operation...`);
  while (true) {
    const res = await client.request({ url: opUrl });
    if (res.data.done) {
      if (res.data.error) {
        throw new Error(`${label} operation failed: ` + JSON.stringify(res.data.error));
      }
      console.log(`[Deploy] ✓ ${label} completed successfully.`);
      return res.data;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function main() {
  const serviceKeyPath = path.resolve('servicekey.json');
  if (!fs.existsSync(serviceKeyPath)) {
    throw new Error('servicekey.json not found in project root.');
  }

  const sa = JSON.parse(fs.readFileSync(serviceKeyPath, 'utf8'));
  const projectId = sa.project_id || 'studio-9955473018-e374d';
  const location = process.env.DATA_CONNECT_LOCATION || 'us-east4';
  const serviceId = process.env.DATA_CONNECT_SERVICE || `${projectId}-service`;
  const connectorId = 'historias';

  console.log(`[Deploy] Target: projects/${projectId}/locations/${location}/services/${serviceId}`);

  const auth = new GoogleAuth({
    credentials: sa,
    scopes: ['https://www.googleapis.com/auth/cloud-platform']
  });
  const client = await auth.getClient();

  // 1. Deploy Schema
  const schemaPath = path.resolve('dataconnect/schema/schema.gql');
  const schemaGql = fs.readFileSync(schemaPath, 'utf8');
  const schemaUrl = `https://firebasedataconnect.googleapis.com/v1/projects/${projectId}/locations/${location}/services/${serviceId}/schemas/main?updateMask=source`;

  console.log('[Deploy] Uploading schema (schema.gql)...');
  const schemaRes = await client.request({
    url: schemaUrl,
    method: 'PATCH',
    data: {
      source: {
        files: [{ path: 'schema.gql', content: schemaGql }]
      }
    }
  });

  if (schemaRes.data.name && !schemaRes.data.done) {
    await waitForOperation(client, schemaRes.data.name, 'Schema');
  } else {
    console.log('[Deploy] ✓ Schema updated.');
  }

  // 2. Deploy Connector
  const queriesGql = fs.readFileSync(path.resolve('dataconnect/connector/queries.gql'), 'utf8');
  const mutationsGql = fs.readFileSync(path.resolve('dataconnect/connector/mutations.gql'), 'utf8');
  const connectorUrl = `https://firebasedataconnect.googleapis.com/v1/projects/${projectId}/locations/${location}/services/${serviceId}/connectors/${connectorId}?updateMask=source`;

  console.log(`[Deploy] Uploading connector "${connectorId}" (queries.gql, mutations.gql)...`);
  const connectorRes = await client.request({
    url: connectorUrl,
    method: 'PATCH',
    data: {
      source: {
        files: [
          { path: 'queries.gql', content: queriesGql },
          { path: 'mutations.gql', content: mutationsGql }
        ]
      }
    }
  });

  if (connectorRes.data.name && !connectorRes.data.done) {
    await waitForOperation(client, connectorRes.data.name, 'Connector');
  } else {
    console.log('[Deploy] ✓ Connector updated.');
  }

  console.log('[Deploy] ✅ All Data Connect services deployed successfully!');
}

main().catch((err) => {
  console.error('[Deploy] ❌ Error:', err.response?.data || err.message);
  process.exit(1);
});
