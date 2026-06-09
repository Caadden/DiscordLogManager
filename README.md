# Update Archiver Bot

A Discord bot that automatically moves messages from #current-updates to #update-archive after 24 hours — keeping your game dev server clutter-free.

How it works:
- Every 5 minutes, the bot checks #current-updates for messages older than 24 hours.
- Old messages get reposted to #update-archive as an embed (author name, avatar, content, images).
- The original is deleted from #current-updates.
- On startup, it backfills any existing messages it hasn't seen yet (up to the last 100).
- Tracked message data is saved to tracked.json so it survives restarts.
