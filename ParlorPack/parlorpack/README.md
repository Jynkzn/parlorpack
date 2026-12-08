# Parlor Pack

Three party games for a room full of friends. One screen shows the game
(laptop or TV), everyone else plays on their phone. No dependencies.

## Run it

1. Install Node.js 16 or newer.
2. In this folder run: `node server.js`
3. Open the host screen at `http://localhost:3000` (cast it or plug into a TV).
4. Players on the same Wi-Fi open the `/play` address printed in the terminal
   (for example `http://192.168.1.20:3000/play`) and enter the 4-letter room code.
5. The host picks a game from the menu and presses Start.

Up to 8 players. "End game" on the host screen returns to the menu at any time.

## The games

### Bluffsy (2+ players)
A trivia question with a blank appears. Everyone writes a fake answer, then
everyone picks the one they think is true. +500 for the truth, +250 each time
someone picks your lie. Five rounds, the last one worth double.

### Spin Cycle (3+ players)
1. Everyone gets a different silly prompt and writes a short answer.
2. Each answer is handed to two other players, who can't see the original
   question. They each write a headline that gives it a new context, following
   a random angle ("make it sound like a conspiracy theory").
3. For every answer, the headlines go head to head and everyone who didn't
   write one votes. +100 per vote, +200 bonus for a unanimous win.

### Fangs & Flirts (4+ players)
Secret monsters hide among the humans (1 monster, or 2 with 7-8 players).
Each round:
1. **Mingle**: send private messages (8 per night) to figure out who to trust.
2. **Dates**: everyone secretly picks a date. A monster eats whoever it dates,
   unless that person is in a mutual match with another human. If you survive
   a mutual match, your partner must be human!
3. **Morning**: the host reveals who was eaten.
4. **Vote**: the group votes to banish a suspect (ties banish nobody).

Humans win when every monster is gone. Monsters win once they equal the humans.

## Customise

All in `server.js`:
- Bluffsy questions: `BLUFF_QS`
- Spin Cycle prompts and angles: `SPIN_PROMPTS`, `SPIN_ANGLES`
- Monster types, DM limit: `MON_TYPES`, `MAX_DMS`
- Port: `PORT=8080 node server.js`
