#!/usr/bin/env node
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });

input.on("line", (line) => {
	const request = JSON.parse(line);

	if (request.text === "malformed") return console.log("not json");

	if (request.text === "exit") {
		console.error("controlled exit");
		return process.exit(1);
	}

	if (request.text === "failure")
		return console.log(JSON.stringify({ error: "controlled failure" }));

	setTimeout(
		() =>
			console.log(
				JSON.stringify({ audio: Buffer.from(request.text).toString("base64") }),
			),
		request.text === "first" ? 50 : 0,
	);
});
