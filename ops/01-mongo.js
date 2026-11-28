// The official MongoDB image runs this once, when its data volume is empty.
db.getSiblingDB("motorlog").createUser({
  user: "motorlog",
  pwd: process.env.APP_MONGO_PASSWORD,
  roles: [{ role: "readWrite", db: "motorlog" }]
});
