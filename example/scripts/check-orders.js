const { readFileSync } = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// CLI argument parsing (before heavy imports so --help works without deps)
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);

function getArg(name, defaultValue) {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1) return defaultValue;
  return args[idx + 1];
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
Usage: node check-orders.js --table-name <name> [options]

Reads order IDs from order-ids.json (produced by seed-events.js) and fetches
the head state record for each order from DynamoDB.

Options:
  --table-name  DynamoDB entities table name (required, or set ENTITY_TABLE_NAME env var)
  --file        Path to order IDs JSON file (default: ./order-ids.json)
  --region      AWS region (default: us-east-1)
  --help        Show this help message
`);
  process.exit(0);
}

const tableName = getArg('table-name', process.env.ENTITY_TABLE_NAME);
const idsFile = getArg('file', path.join(__dirname, 'order-ids.json'));
const region = getArg('region', 'us-east-1');

if (!tableName) {
  console.error('Error: --table-name is required (or set ENTITY_TABLE_NAME env var)');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Dependencies (loaded after arg validation)
// ---------------------------------------------------------------------------

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  let orderIds;
  try {
    orderIds = JSON.parse(readFileSync(idsFile, 'utf8'));
  } catch (err) {
    console.error(`Error reading ${idsFile}: ${err.message}`);
    console.error('Run seed-events.js first to generate order-ids.json');
    process.exit(1);
  }

  console.log(`Fetching head state for ${orderIds.length} orders from "${tableName}"\n`);

  let found = 0;
  let missing = 0;

  for (const orderId of orderIds) {
    const { Item } = await ddb.send(new GetCommand({
      TableName: tableName,
      Key: { pk: orderId, sk: 'order' },
    }));

    if (!Item) {
      console.log(`  ${orderId}  — NOT FOUND`);
      missing++;
      continue;
    }

    found++;
    const { pk, sk, discriminator, ttl, ...fields } = Item;
    console.log(`  ${orderId}  — ${JSON.stringify(fields)}`);
  }

  console.log('\n--- Summary ---');
  console.log(`Found:   ${found}`);
  console.log(`Missing: ${missing}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
