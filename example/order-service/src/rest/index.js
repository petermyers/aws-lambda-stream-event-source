import api from 'lambda-api';

import order from './routes/order';

const app = api();

order(app);

export const handle = async (event, context) => app.run(event, context);
