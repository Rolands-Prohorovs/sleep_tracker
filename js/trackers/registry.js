// Every tracker is listed here. To add one (gym, food, money…):
//   1. create js/trackers/<id>/<id>.js exporting `async mount(root, ctx)`
//      which returns { route(sub, params), unmount() }
//   2. add its SQL file in sql/ (own table + RLS + grants)
//   3. add one line below.
// Modules are loaded only when opened.

export const trackers = [
  { id: 'sleep', title: 'Sleep', load: () => import('./sleep/sleep.js') },
];
