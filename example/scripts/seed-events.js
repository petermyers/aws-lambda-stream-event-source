const { randomUUID } = require('crypto');
const { writeFileSync } = require('fs');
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
Usage: node seed-events.js --bus-name <name> [options]

Options:
  --bus-name   EventBridge bus name (required, or set BUS_NAME env var)
  --count      Number of orders to simulate (default: 10)
  --region     AWS region (default: us-east-1)
  --help       Show this help message
`);
  process.exit(0);
}

const busName = getArg('bus-name', process.env.BUS_NAME);
const count = parseInt(getArg('count', '10'), 10);
const region = getArg('region', 'us-east-1');

if (!busName) {
  console.error('Error: --bus-name is required (or set BUS_NAME env var)');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Dependencies (loaded after arg validation)
// ---------------------------------------------------------------------------

const { faker } = require('@faker-js/faker');
const { EventBridgeClient, PutEventsCommand } = require('@aws-sdk/client-eventbridge');

const SOURCE = 'example-order-service';

const client = new EventBridgeClient({ region });

// ---------------------------------------------------------------------------
// Event generators
// ---------------------------------------------------------------------------

function generateItem() {
  return {
    name: faker.commerce.productName(),
    price: parseFloat(faker.commerce.price({ min: 5, max: 200 })),
    quantity: faker.number.int({ min: 1, max: 5 }),
  };
}

function placeOrderDetail(partitionKey) {
  const itemCount = faker.number.int({ min: 1, max: 5 });
  const items = Array.from({ length: itemCount }, generateItem);
  return {
    type: 'place-order',
    partitionKey,
    customerName: faker.person.fullName(),
    items,
  };
}

function addItemDetail(partitionKey) {
  return {
    type: 'add-item',
    partitionKey,
    item: generateItem(),
  };
}

function shipOrderDetail(partitionKey) {
  return {
    type: 'ship-order',
    partitionKey,
    trackingNumber: faker.string.alphanumeric(12).toUpperCase(),
  };
}

function cancelOrderDetail(partitionKey) {
  return {
    type: 'cancel-order',
    partitionKey,
    reason: faker.lorem.sentence(),
  };
}

function toEntry(detail) {
  return {
    EventBusName: busName,
    Source: SOURCE,
    DetailType: detail.type,
    Detail: JSON.stringify(detail),
  };
}

// ---------------------------------------------------------------------------
// Batched PutEvents (max 10 entries per call)
// ---------------------------------------------------------------------------

async function putEventsBatched(entries) {
  const BATCH_SIZE = 10;
  let sent = 0;
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const batch = entries.slice(i, i + BATCH_SIZE);
    await client.send(new PutEventsCommand({ Entries: batch }));
    sent += batch.length;
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log(`Seeding ${count} orders to bus "${busName}" in ${region}\n`);

  const totals = {
    'place-order': 0,
    'add-item': 0,
    'ship-order': 0,
    'cancel-order': 0,
  };
  let totalEvents = 0;
  const orderIds = [];

  for (let i = 0; i < count; i++) {
    const orderId = randomUUID();
    orderIds.push(orderId);
    const entries = [];

    // Every order starts with a place-order event
    const placeDetail = placeOrderDetail(orderId);
    entries.push(toEntry(placeDetail));
    totals['place-order']++;

    // 50% chance of 1-3 add-item events
    if (faker.datatype.boolean()) {
      const addCount = faker.number.int({ min: 1, max: 3 });
      for (let j = 0; j < addCount; j++) {
        entries.push(toEntry(addItemDetail(orderId)));
        totals['add-item']++;
      }
    }

    // Outcome: 60% ship, 20% cancel, 20% stay as placed
    const roll = Math.random();
    if (roll < 0.6) {
      entries.push(toEntry(shipOrderDetail(orderId)));
      totals['ship-order']++;
    } else if (roll < 0.8) {
      entries.push(toEntry(cancelOrderDetail(orderId)));
      totals['cancel-order']++;
    }

    const sent = await putEventsBatched(entries);
    totalEvents += sent;
    console.log(
      `  Order ${i + 1}/${count}  ${orderId}  — ${sent} event(s)  (running total: ${totalEvents})`,
    );

    // Small delay between orders
    if (i < count - 1) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  const outFile = path.join(__dirname, 'order-ids.json');
  writeFileSync(outFile, JSON.stringify(orderIds, null, 2));

  console.log('\n--- Summary ---');
  console.log(`Total orders:  ${count}`);
  console.log(`Total events:  ${totalEvents}`);
  Object.entries(totals).forEach(([type, n]) => {
    console.log(`  ${type}: ${n}`);
  });
  console.log(`\nOrder IDs written to ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
