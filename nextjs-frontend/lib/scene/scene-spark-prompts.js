/**
 * Side-effect-free curated Scene Spark prompts shared by Orbit controls and Character Studio.
 */
export const SCENE_SPARK_MOODS = ['cozy', 'mystery', 'adventure', 'tension'];

export const SCENE_SPARKS = {
  cozy: [
    '*Rain taps against the window of the last cafe still open. There is only one free seat, across from you.* "Mind if I stay until the storm passes?"',
    '*The power goes out just as dinner is ready. You find two candles and a very suspicious board game.* "We could make an evening of this."',
    '*An exhausted stray cat has decided that both of you belong to it. Neither of you is willing to leave first.* "So... joint custody?"',
  ],
  mystery: [
    '*A sealed letter arrives with tomorrow\'s date. Inside is a photograph of the two of you in a place you have never visited.* "Tell me you know what this means."',
    '*At midnight, every clock in the city stops. Only the old payphone beside you keeps ringing.* "Should we answer it?"',
    '*You find your own handwriting in a borrowed book. The final sentence says not to trust the person at the door. Someone knocks.* "Were you expecting anyone?"',
  ],
  adventure: [
    '*The last train leaves in three minutes. In your pocket is a one-way ticket and a map that redraws itself.* "Are you coming, or am I doing something reckless alone?"',
    '*A door appears where there was only a wall yesterday. Warm light spills out onto the pavement, and someone inside calls your name.* "One look. Then we leave. Deal?"',
    '*Your ordinary shortcut ends at a floating market above the clouds. A merchant insists that you have already paid for something.* "I think our afternoon just got complicated."',
  ],
  tension: [
    '*The elevator stops between floors just after an argument neither of you was ready to finish.* "Well. I suppose we have time to talk now."',
    '*You both reach for the same envelope. Neither of you is supposed to be here, and footsteps are getting closer.* "We can explain this badly, or leave together."',
    '*The truth finally comes out, five minutes before you are meant to say goodbye.* "Were you ever going to tell me?"',
  ],
};

export function nextSceneSpark(mood, previous = -1, random = Math.random) {
  const prompts = SCENE_SPARKS[mood] || SCENE_SPARKS.cozy;
  const index = previous >= 0
    ? (previous + 1 + Math.floor(random() * (prompts.length - 1))) % prompts.length
    : Math.floor(random() * prompts.length);
  return { index, text: prompts[index] };
}
