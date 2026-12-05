# Stokka print agent

The Stokka server runs in the cloud and cannot open a connection to a printer inside your warehouse. The agent fixes that: it runs on a computer **inside** your network, asks the server for labels, and prints them on the local printers. It only makes outgoing connections, so no router or firewall change is needed.

1. In Stokka, Settings → Devices & printing → **Add device** → type **Print agent**. Copy the code.
2. On a computer in the warehouse network (Node 18+): `node agent.mjs enroll CODE --url https://your-stokka-address/api`
3. Keep it running: `node agent.mjs` (use a service, Task Scheduler, systemd or pm2 so it starts with the computer).
4. Add each label printer (its local address, port 9100) with **Reached through** set to this agent.

Labels wait up to 30 minutes for the agent; Settings shows each as Waiting, Printed or Failed. The agent refuses any address that is not on a private network.
