const app = require('./app');
const { init } = require('./db');

const port = process.env.PORT || 3000;
init()
  .then(() => app.listen(port, () => console.log(`Listening on port ${port}`)))
  .catch((e) => {
    console.error('Could not start:', e.message);
    process.exit(1);
  });
