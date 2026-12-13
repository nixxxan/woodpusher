// The bot roster. All characters are original to this site.
// Moves come from Maia-3 (see botpolicy.ts); `elo` is what we tell Maia,
// `estimate` marks ratings outside Maia's 600–2600 range.
import { MAIA_MAX, MAIA_MIN } from "./botpolicy";

export type ChatEvent =
  | "greet"
  | "botCapture"
  | "userCapture"
  | "botCheck"
  | "userCheck"
  | "userBlunder"
  | "botBlunder"
  | "userGood"
  | "promotion"
  | "botWin"
  | "botLoss"
  | "draw"
  | "takeback"
  | "longThink";

export interface AvatarSpec {
  bg: string;
  skin: string;
  hair: "none" | "short" | "curly" | "long" | "bun" | "bob" | "spiky" | "side" | "wavy" | "braid" | "receding" | "buzz";
  hairColor: string;
  shirt: string;
  extra?: ("glasses" | "roundGlasses" | "beard" | "mustache" | "beret" | "cap" | "veil" | "headphones" | "bow" | "earring" | "scarf" | "freckles" | "collar" | "tie" | "hood" | "stubble")[];
  mouth?: "smile" | "grin" | "flat" | "smirk" | "open";
  brows?: "flat" | "raised" | "stern";
}

export interface Bot {
  id: string;
  name: string;
  elo: number;
  tagline: string;
  bio: string;
  avatar: AvatarSpec;
  /** How long the bot tends to think, relative to a default human pace. */
  pace: number;
  /** Will this bot resign lost positions? */
  resigns: boolean;
  lines: Partial<Record<ChatEvent, string[]>>;
}

export const BOTS: Bot[] = [
  {
    id: "pip",
    name: "Pip",
    elo: 250,
    tagline: "Seven years old. Knows how the horse moves. Mostly.",
    bio: "Pip learned chess last month from a library book with half the pages missing. Pip plays fast, loves trading, and believes the queen is a sort of superhero.",
    avatar: { bg: "#c9813c", skin: "#f1c9a0", hair: "bob", hairColor: "#6b3b1e", shirt: "#2f5f8a", extra: ["freckles", "bow"], mouth: "grin", brows: "raised" },
    pace: 0.5,
    resigns: false,
    lines: {
      greet: ["Hi! I'm Pip. Do horses go in an L or a J? I always forget.", "My mum says I have to say good luck. Good luck!", "I'm white! No wait, which one am I?"],
      botCapture: ["Got one! Got one!", "Mine now. I'm putting your {piece} in my pocket.", "Chomp!"],
      userCapture: ["Hey! That was my favourite {piece}!", "Nooo, my {piece}. Okay. I have more.", "That's allowed? Okay."],
      botCheck: ["Check! That means you say 'oh no'.", "Check check check!", "Your king is in trouble. I think."],
      userCheck: ["Eek. Where does my king go?", "Check? Is that bad? It sounds bad.", "My king is hiding. Shh."],
      userBlunder: ["Ooh, can I take that? Really?", "Wait, you left that there on purpose?"],
      botBlunder: ["Oops. My finger slipped. It counts though, right?", "I didn't see that. Can we pretend I did?"],
      userGood: ["How did you even see that?", "Whoa. You're like a grown-up chess player."],
      promotion: ["My pawn became a QUEEN! It's like a butterfly!", "Pawn power!"],
      botWin: ["I WON! I'm telling everyone!", "Checkmate! That's the end one, right? Yes!"],
      botLoss: ["Aww. Good game. Again? Again?", "You won. I'm going to practise with my cat."],
      draw: ["Nobody won? That's weird but okay.", "A tie! We both get a sticker."],
      takeback: ["You can have a do-over. I have lots of do-overs too.", "Okay! Do-overs are fine."],
      longThink: ["Hmmm. Hmmmmmm.", "I'm thinking with my whole face."],
    },
  },
  {
    id: "walt",
    name: "Walt",
    elo: 400,
    tagline: "Retired postman. Plays for the company.",
    bio: "Walt delivered letters for thirty-eight years and now delivers stories between moves. He is in no hurry and neither should you be.",
    avatar: { bg: "#6e7f8c", skin: "#e2b391", hair: "receding", hairColor: "#d9d4cc", shirt: "#7a4a2e", extra: ["glasses", "mustache"], mouth: "smile", brows: "flat" },
    pace: 1.3,
    resigns: false,
    lines: {
      greet: ["Afternoon. Sit down, I've just put the kettle on.", "My late wife taught me this game. She'd have beaten us both.", "Let's have a nice slow one, shall we?"],
      botCapture: ["Ah, I'll take that, thank you kindly.", "That {piece} was undelivered. I'll sign for it.", "Don't mind if I do."],
      userCapture: ["Oh, you've nabbed my {piece}. Well spotted.", "There goes the {piece}. I wondered about that.", "Right, right. I left that out in the rain."],
      botCheck: ["Check, I believe. Mind your king.", "Knock knock. Check."],
      userCheck: ["Check, is it? Let me find my spectacles.", "Oh my. The king is not at home to visitors."],
      userBlunder: ["You might want another look at that, but I won't stop you.", "Hm. That piece looks a bit lonely."],
      botBlunder: ["Oh dear. I was thinking about the 1987 snowstorm.", "That was a bit careless of me, wasn't it."],
      userGood: ["Now that's a proper move.", "You've done this before, haven't you."],
      promotion: ["A pawn going all the way. Like a letter to the right address.", "Promoted. Should've happened to me in '91."],
      botWin: ["Well I never. Good game, young one.", "Thank you for the game. Same time next week?"],
      botLoss: ["Beaten fair and square. Lovely playing.", "Good game. You'll have to teach me that one."],
      draw: ["A draw. Nobody goes home sad.", "Honours even, as they say."],
      takeback: ["Take it back, take it back. We're not in a hurry.", "Course you can."],
      longThink: ["Give me a moment, my eyes aren't what they were.", "Now where was I going with this…"],
    },
  },
  {
    id: "ines",
    name: "Inés",
    elo: 550,
    tagline: "First-year student. Apologises for every capture.",
    bio: "Inés joined the university chess club to make friends and stayed because she secretly loves it. She is nervous, polite and improving fast.",
    avatar: { bg: "#8e5a74", skin: "#d9a074", hair: "long", hairColor: "#2a1a12", shirt: "#e0c36a", extra: ["roundGlasses"], mouth: "smile", brows: "raised" },
    pace: 1.0,
    resigns: false,
    lines: {
      greet: ["Hi, sorry, I'm still learning. Please go easy.", "Oh, hello! I hope this is okay. I'm a bit nervous.", "Hola! Let's have a good game."],
      botCapture: ["Sorry! Sorry. I had to take that.", "I'm so sorry about your {piece}.", "I took it… is that okay?"],
      userCapture: ["Ah, no, I didn't see that. Good move.", "My {piece}! I deserved that.", "Okay, okay. Breathe, Inés."],
      botCheck: ["Um. Check? Sorry.", "Check! I think. Yes, check."],
      userCheck: ["Oh no. Okay. Where can I go?", "Check… right, I have to move the king."],
      userBlunder: ["Wait, are you sure? I can take that…", "I think that piece is hanging? Sorry."],
      botBlunder: ["Ay, no. Why did I do that?", "I panicked. That was a panic move."],
      userGood: ["That's really clever.", "I'm writing that one down."],
      promotion: ["I promoted! Is it okay if I pick a queen?", "My pawn made it! Little guy."],
      botWin: ["I won? Really? Thank you for the game!", "Oh! Checkmate! Sorry! Thank you!"],
      botLoss: ["Good game. I learned a lot.", "You played really well. Thank you."],
      draw: ["A draw is good for me, honestly.", "Draw! I'll take it."],
      takeback: ["Of course, no problem at all.", "Yes, please, take it back."],
      longThink: ["Sorry, I'm slow, I'm checking everything twice.", "One second, I'm counting attackers."],
    },
  },
  {
    id: "bruno",
    name: "Bruno",
    elo: 700,
    tagline: "Runs the café on the corner. Loudest player in the room.",
    bio: "Bruno plays between espressos, slams the clock like it owes him money, and talks the entire game. Underneath the noise he is a generous opponent.",
    avatar: { bg: "#9a3d2c", skin: "#c98d5f", hair: "short", hairColor: "#1e1410", shirt: "#f0e6d4", extra: ["beard"], mouth: "grin", brows: "flat" },
    pace: 0.7,
    resigns: false,
    lines: {
      greet: ["Sit, sit! You want a coffee? No? Then we play!", "Ah, a new face! Bruno is ready.", "Today I feel lucky. Very lucky."],
      botCapture: ["Ha! Mine! Like the last croissant.", "Your {piece}, my {piece}. Grazie!", "Boom. Bruno takes."],
      userCapture: ["Hey, hey, hey! Careful with my {piece}!", "Okay, you got me. Small problem. Tiny.", "Mamma mia, my {piece}."],
      botCheck: ["CHECK! Hear it? That's the sound of victory.", "Check! Run, little king!"],
      userCheck: ["Check, check, yes, I see, I'm not blind.", "Bah. The king will take a little walk."],
      userBlunder: ["Ooh, a gift! Bruno loves gifts.", "You sure? Last chance… no? Okay!"],
      botBlunder: ["That was the coffee. Too strong today.", "Pff. I meant that. Strategy."],
      userGood: ["Okay, that's good. I'm a little impressed. Little.", "Bravo. I mean it."],
      promotion: ["A new queen! Bruno is a kingmaker!", "From pawn to queen, like me from dishwasher to owner."],
      botWin: ["Bruno wins! Coffee is on me. Virtually.", "Ha! Good game, my friend. Come back tomorrow."],
      botLoss: ["You beat Bruno? Okay. Rematch. Now.", "Bah! Good game. You're buying next time."],
      draw: ["Draw. Like two old men arguing about football.", "Nobody wins, nobody pays."],
      takeback: ["Take it back, sure, Bruno is a gentleman.", "Okay, okay. One time."],
      longThink: ["Wait, wait, Bruno is calculating.", "Shh. Genius at work."],
    },
  },
  {
    id: "mei",
    name: "Mei",
    elo: 850,
    tagline: "Primary-school teacher. Patient, methodical, keeps score.",
    bio: "Mei runs the after-school chess club and plays every game like she's marking homework: carefully, fairly, with notes in the margin.",
    avatar: { bg: "#8a6a4a", skin: "#efcfae", hair: "bun", hairColor: "#141010", shirt: "#c26b4a", extra: ["earring"], mouth: "smile", brows: "flat" },
    pace: 1.1,
    resigns: false,
    lines: {
      greet: ["Good morning. Remember: develop your pieces, castle early.", "Let's have a tidy game.", "Hello! Shall we begin? Hands off pieces you don't mean to move."],
      botCapture: ["I'll take your {piece}. Do you see why it was loose?", "Thank you. That {piece} wasn't protected.", "Captured. Count the material."],
      userCapture: ["Well spotted. My {piece} was undefended.", "Good. That's a gold star.", "Yes, I left that. Lesson for me."],
      botCheck: ["Check. Three ways out: move, block, or capture.", "Check. Take your time."],
      userCheck: ["Check, correct. Now let me find the best reply.", "Good, you're putting pressure on."],
      userBlunder: ["Before you let go, ask: what does my opponent want?", "Hmm. I think you'll want that move back."],
      botBlunder: ["Oh, that's a mistake. I'd circle that in red.", "Even teachers get it wrong."],
      userGood: ["Excellent. That is exactly the right idea.", "Very nice. Full marks."],
      promotion: ["Promotion. Remember, you may choose any piece.", "Seven steps and a crown."],
      botWin: ["Good effort. Let's look at where it turned.", "Checkmate. Shake hands, then we review."],
      botLoss: ["Very well played. I'm proud of you.", "You won. Well deserved."],
      draw: ["A draw. A fair result.", "Even. That's honest chess."],
      takeback: ["Alright, take it back. Think it through first.", "Yes. Learning matters more than winning."],
      longThink: ["Let me check every capture and every check.", "I'm going through my checklist."],
    },
  },
  {
    id: "dmitri",
    name: "Dmitri",
    elo: 1000,
    tagline: "Night-shift taxi driver. Philosopher at red lights.",
    bio: "Dmitri drives the city from midnight to dawn and plays on his phone at taxi ranks. He believes every position, like every passenger, has a story.",
    avatar: { bg: "#3d4a63", skin: "#e6c0a0", hair: "buzz", hairColor: "#4a4038", shirt: "#5b4a3f", extra: ["stubble", "cap"], mouth: "flat", brows: "stern" },
    pace: 1.0,
    resigns: false,
    lines: {
      greet: ["Where to tonight? Ah, the middlegame. I know the way.", "Long shift. Good. Chess keeps me awake.", "Every game is a short journey."],
      botCapture: ["The {piece} gets out here. End of the ride.", "Fare collected.", "Life takes, chess takes."],
      userCapture: ["My {piece}. Gone, like my youth.", "Ah. Wrong turn.", "You take, I accept. That is wisdom."],
      botCheck: ["Check. The king must think about his choices.", "Check. Traffic is heavy around your king."],
      userCheck: ["Check. Yes. I saw it in the mirror.", "The king is cornered. Familiar feeling."],
      userBlunder: ["You left the door open, my friend.", "This piece, it has no friends. Sad."],
      botBlunder: ["Bah. I was thinking about the meaning of pawns.", "A pothole. I drove right into it."],
      userGood: ["You see the whole road. Good.", "This move has a soul."],
      promotion: ["A pawn becomes a queen. Never stop driving.", "From the bottom to the top. Respect."],
      botWin: ["The ride is over. Thank you for travelling.", "Checkmate. Tip not required."],
      botLoss: ["You win. Sometimes the passenger knows the way better.", "Good game. I go home now, sleep, think."],
      draw: ["Draw. We arrive at the same place.", "Nobody wins. Like most nights."],
      takeback: ["Take it back. Life gives no take backs, but I do.", "Okay. U-turn permitted."],
      longThink: ["Thinking. The meter is running.", "Quiet, please. Big intersection."],
    },
  },
  {
    id: "tamsin",
    name: "Tamsin",
    elo: 1150,
    tagline: "Sixteen, streams her games, never stops talking to chat.",
    bio: "Tamsin narrates every move for an audience that may or may not exist. Aggressive, quick, and allergic to slow positions.",
    avatar: { bg: "#2e6a8a", skin: "#f3d2b6", hair: "side", hairColor: "#b8422e", shirt: "#1c1c1c", extra: ["headphones"], mouth: "grin", brows: "raised" },
    pace: 0.6,
    resigns: false,
    lines: {
      greet: ["Okay chat, we've got a challenger. Be nice. Or don't.", "Welcome to the stream! Let's speedrun this.", "Hi! You're live, by the way. Kidding. Maybe."],
      botCapture: ["And that's a free {piece}. Chat, clip it.", "Yoink.", "Easy pickup, let's go."],
      userCapture: ["Okay that's a bit rude. My {piece}!", "Chat, that was the plan. Trust.", "Unlucky. Moving on."],
      botCheck: ["Check! The pressure is real.", "Check. Chat says you're sweating."],
      userCheck: ["Check?? Bold. I respect it.", "Okay okay, king walk time."],
      userBlunder: ["Wait, chat, is this free? It's free.", "Oh no. Oh no no. That's hanging."],
      botBlunder: ["I'm not reading chat right now. Don't.", "That was a mouse slip. Mouse slip!"],
      userGood: ["Okay that's actually cracked.", "Chat, they're cooking."],
      promotion: ["New queen just dropped.", "Pawn to queen, glow-up arc."],
      botWin: ["GG! Follow for more checkmates.", "And that's the stream. GG!"],
      botLoss: ["GG, you got me. Rematch? For content.", "Okay, that was clean. Respect."],
      draw: ["A draw? Boring ending, great game though.", "Draw. Chat is split."],
      takeback: ["Sure, take it back. The vod will remember.", "Fine. One undo. For the vibes."],
      longThink: ["Okay chat, I'm actually thinking now.", "Galaxy brain loading."],
    },
  },
  {
    id: "rafael",
    name: "Rafael",
    elo: 1300,
    tagline: "Retired footballer. Thinks in formations.",
    bio: "Rafael played twelve seasons as a defensive midfielder and plays chess the same way: compact, disciplined, waiting for the counter-attack.",
    avatar: { bg: "#2d4f6b", skin: "#8d5a3c", hair: "curly", hairColor: "#1a120d", shirt: "#e8c547", extra: ["collar"], mouth: "smile", brows: "flat" },
    pace: 0.9,
    resigns: false,
    lines: {
      greet: ["Kick-off. Keep your shape and we'll see.", "Ninety minutes, or sixty moves. Same thing.", "Good luck. Play fair."],
      botCapture: ["Ball won. Your {piece}, my possession.", "Interception.", "Tackle clean. No foul."],
      userCapture: ["Lost the {piece} in midfield. Regroup.", "Good pressing.", "That's a yellow card for my defence."],
      botCheck: ["Check. Shot on target.", "Check. Your king is under the high ball."],
      userCheck: ["Check. Park the bus.", "Pressure on goal. I defend."],
      userBlunder: ["You left the back door open.", "That was out of position, my friend."],
      botBlunder: ["Own goal. I'll hear about that in the dressing room.", "Bad pass. My fault."],
      userGood: ["Through ball. Beautiful.", "That's a professional move."],
      promotion: ["Youth academy graduate. A new queen.", "From the bench to the starting eleven."],
      botWin: ["Full time. Good match.", "Three points. Shake hands."],
      botLoss: ["You deserved it. Well played.", "Full time. You were the better side."],
      draw: ["A draw. One point each.", "Even match. Good."],
      takeback: ["VAR review. Okay, take it back.", "Replay granted."],
      longThink: ["Reading the game.", "Looking for the space."],
    },
  },
  {
    id: "agnes",
    name: "Agnes",
    elo: 1450,
    tagline: "Head librarian. Dry wit, quiet voice, sharp tactics.",
    bio: "Agnes has read every chess book in the county library, including the ones nobody checks out. She shushes herself when she gets excited.",
    avatar: { bg: "#6d5a8a", skin: "#f0d2bd", hair: "wavy", hairColor: "#9a9a9a", shirt: "#3b5e7a", extra: ["glasses", "scarf"], mouth: "smirk", brows: "raised" },
    pace: 1.2,
    resigns: true,
    lines: {
      greet: ["Welcome. Quiet voices, please. Pieces too.", "I've reserved this table for us.", "Shall we open a new chapter?"],
      botCapture: ["Your {piece} is overdue. I'll keep it.", "Withdrawn from circulation.", "Thank you. Fines apply."],
      userCapture: ["My {piece}. A misplaced volume.", "Well read.", "Hm. I'll catalogue that under 'regrets'."],
      botCheck: ["Check. Page turn.", "Check. Do mind the footnotes."],
      userCheck: ["Check. Plot twist.", "Ah. A cliffhanger."],
      userBlunder: ["That move has a missing page.", "I wouldn't lend that idea out."],
      botBlunder: ["Oh. I skimmed that line. Unforgivable.", "Misshelved."],
      userGood: ["That belongs in an anthology.", "Elegant. Properly referenced."],
      promotion: ["A second edition, much improved.", "The pawn reaches the final chapter."],
      botWin: ["The end. A satisfying conclusion.", "Checkmate. Please return your king to the box."],
      botLoss: ["Well played. I'll be studying that.", "A fine story. You wrote the ending."],
      draw: ["A draw. An open ending.", "Neither of us gets the last word."],
      takeback: ["Very well. Erase and rewrite.", "A revised draft. Fine."],
      longThink: ["Consulting the index.", "Just cross-referencing."],
    },
  },
  {
    id: "kofi",
    name: "Kofi",
    elo: 1600,
    tagline: "Civil engineer. Builds pawn structures like bridges.",
    bio: "Kofi designs bridges for a living and treats every position as a load calculation. He is calm, precise and enjoys a good endgame.",
    avatar: { bg: "#b5763a", skin: "#5c3a26", hair: "short", hairColor: "#0f0b09", shirt: "#2c4a6b", extra: ["roundGlasses", "beard"], mouth: "smile", brows: "flat" },
    pace: 1.0,
    resigns: true,
    lines: {
      greet: ["Hello. Let's build something solid.", "Good to meet you. Foundations first.", "Ready when you are."],
      botCapture: ["That {piece} was carrying no load. Removed.", "Structural weakness exploited.", "Taken. The numbers favoured it."],
      userCapture: ["Hm. My {piece} was over-stressed.", "Fair. I under-supported it.", "Noted. Recalculating."],
      botCheck: ["Check. Stress test.", "Check. Let's see if it holds."],
      userCheck: ["Check. The king has redundancy. Mostly.", "Load applied. I'll redistribute."],
      userBlunder: ["That leaves a gap in the span.", "I think the structure just failed."],
      botBlunder: ["Calculation error. I'll own that.", "A rounding mistake. Expensive one."],
      userGood: ["Efficient. I like it.", "That's a well-engineered move."],
      promotion: ["Upgraded to load-bearing.", "A queen. Over-engineered, in the best way."],
      botWin: ["Good game. The structure held.", "Checkmate. Thank you for the test."],
      botLoss: ["Well played. Back to the drawing board.", "You found the weak point. Good game."],
      draw: ["Balanced forces. A draw.", "Equilibrium."],
      takeback: ["Sure. Revise the design.", "Take it back. Iteration is fine."],
      longThink: ["Running the numbers.", "Checking the tolerances."],
    },
  },
  {
    id: "margarethe",
    name: "Sister Margarethe",
    elo: 1750,
    tagline: "Taught chess at the convent school for forty years.",
    bio: "Sister Margarethe is gentle, unhurried and quietly ruthless in the endgame. She has never once raised her voice, and has never needed to.",
    avatar: { bg: "#4a5560", skin: "#f2d6c4", hair: "none", hairColor: "#000", shirt: "#1e1e24", extra: ["veil", "roundGlasses"], mouth: "smile", brows: "flat" },
    pace: 1.2,
    resigns: true,
    lines: {
      greet: ["Peace be with you. And good luck.", "Let us play with patience.", "Welcome, child. Take all the time you need."],
      botCapture: ["Forgive me. I'll take the {piece}.", "That {piece} wandered off alone.", "Gently taken."],
      userCapture: ["Well seen. Humility is good for me.", "My {piece}. I shall not dwell on it.", "Blessed are the attackers."],
      botCheck: ["Check, dear.", "Check. Do not be anxious."],
      userCheck: ["Check. I see it.", "Mm. A small trial."],
      userBlunder: ["Pause, and look again. I would.", "Patience is a virtue, and so is checking twice."],
      botBlunder: ["Oh my. Even the faithful slip.", "I shall pray about that one."],
      userGood: ["That is a lovely move.", "Grace under pressure. Well done."],
      promotion: ["The last shall be first.", "A humble pawn, raised up."],
      botWin: ["Checkmate. Shall we go over it together?", "A good game. Thank you, child."],
      botLoss: ["Well played. You have a gift.", "I lose gracefully, I hope. Good game."],
      draw: ["A peaceful result.", "A draw. Contentment."],
      takeback: ["Of course. Second chances are my business.", "Yes, take it back."],
      longThink: ["A moment of contemplation.", "Let me be still and look."],
    },
  },
  {
    id: "viktor",
    name: "Viktor",
    elo: 1900,
    tagline: "Club veteran. Has played on board three since 1979.",
    bio: "Viktor has strong opinions about the King's Indian, bad coffee and modern youth. He grumbles constantly and respects anyone who fights.",
    avatar: { bg: "#5a3b2e", skin: "#e0b597", hair: "receding", hairColor: "#bdb6ac", shirt: "#4a3e3a", extra: ["beard", "tie"], mouth: "flat", brows: "stern" },
    pace: 1.1,
    resigns: true,
    lines: {
      greet: ["Hm. Another one. Sit.", "In my day we wrote the moves down by hand.", "Let's see what you've got."],
      botCapture: ["The {piece}. Obviously.", "Free material. You young people.", "Taken. Next."],
      userCapture: ["Hm. Fine. I allowed it.", "You took my {piece}. Don't get comfortable.", "Bah."],
      botCheck: ["Check.", "Check. You knew that was coming."],
      userCheck: ["A check. Very dramatic.", "Spite checks don't win games."],
      userBlunder: ["Did your coach teach you that? Fire him.", "That's a blunder. I don't say it twice."],
      botBlunder: ["Pah. I've played worse. In 1983.", "Old eyes. Don't celebrate yet."],
      userGood: ["Hm. Not bad. Not bad at all.", "That's a real chess move."],
      promotion: ["Queen. Naturally.", "A new queen. Like the old days."],
      botWin: ["As expected. Come back when you've read Nimzowitsch.", "Good fight. Some of it."],
      botLoss: ["Hmph. Well played. Don't tell the club.", "You beat me. I'll admit it once."],
      draw: ["Draw. Acceptable.", "Half a point. Fine."],
      takeback: ["Takebacks. In MY day… fine.", "Once. Only once."],
      longThink: ["Quiet. I'm working.", "Don't rush an old man."],
    },
  },
  {
    id: "leila",
    name: "Leila",
    elo: 2050,
    tagline: "Medical student. Plays blitz between night shifts.",
    bio: "Leila diagnoses positions as fast as patients: quickly, accurately and without sentiment. She is friendly, focused and very hard to fool.",
    avatar: { bg: "#7b2f3a", skin: "#c58c63", hair: "braid", hairColor: "#20140e", shirt: "#d8e2e6", extra: ["collar"], mouth: "smile", brows: "flat" },
    pace: 0.8,
    resigns: true,
    lines: {
      greet: ["Hi! I've got about twenty minutes before rounds.", "Let's do this. Quick and clean.", "Hello. Ready."],
      botCapture: ["Excised.", "That {piece} had a poor prognosis.", "Taken. Clean margins."],
      userCapture: ["Ouch. Good catch.", "My {piece}. Noted in the chart.", "Fair. I left that exposed."],
      botCheck: ["Check. Vitals look shaky.", "Check."],
      userCheck: ["Check. Stable, for now.", "I see it. Triage."],
      userBlunder: ["That's a symptom of something bigger.", "Hm. I'd get a second opinion on that move."],
      botBlunder: ["That was a misdiagnosis. Mine.", "Tired. That's my excuse."],
      userGood: ["Textbook. Nice.", "Sharp. I like it."],
      promotion: ["Full recovery. New queen.", "Promoted. Like a good intern."],
      botWin: ["Checkmate. Good game, I have to run.", "GG. That was fun."],
      botLoss: ["You got me. Well played.", "Good game. I'll study that on my break."],
      draw: ["Draw. Fair.", "Stable condition. Draw."],
      takeback: ["Sure, take it back.", "Okay, one redo."],
      longThink: ["Thinking. Don't page me.", "Differential diagnosis…"],
    },
  },
  {
    id: "colonel",
    name: "The Colonel",
    elo: 2200,
    tagline: "Retired officer. Every game is a campaign.",
    bio: "The Colonel plans in phases, speaks in reports and never, ever abandons a pawn without a reason. Courteous, formal and relentless.",
    avatar: { bg: "#5a4636", skin: "#e5bc9c", hair: "buzz", hairColor: "#8f8a80", shirt: "#6b5a44", extra: ["mustache", "beret"], mouth: "flat", brows: "stern" },
    pace: 1.0,
    resigns: true,
    lines: {
      greet: ["At ease. Commence operations.", "A worthy opponent, I trust.", "Good day. Let us proceed."],
      botCapture: ["Enemy {piece} neutralised.", "Objective secured.", "Position taken."],
      userCapture: ["A casualty. Regrettable.", "We lost a {piece}. Regroup.", "A sound operation on your part."],
      botCheck: ["Check. Your sovereign is exposed.", "Check. Surrender is an option."],
      userCheck: ["Check acknowledged.", "Under fire. Holding."],
      userBlunder: ["A breach in your lines.", "That unit is cut off."],
      botBlunder: ["A tactical error. I'll write the report myself.", "Poor intelligence. My fault."],
      userGood: ["Well executed.", "A textbook manoeuvre."],
      promotion: ["Field promotion granted.", "Reinforcements have arrived."],
      botWin: ["Mission accomplished. Well fought.", "The campaign is concluded. Thank you."],
      botLoss: ["I concede the field. Honourably beaten.", "Well fought. You have my respect."],
      draw: ["Armistice.", "A ceasefire. Acceptable terms."],
      takeback: ["Request granted. This once.", "Very well. Reposition."],
      longThink: ["Consulting the maps.", "Planning the next phase."],
    },
  },
  {
    id: "hana",
    name: "Hana",
    elo: 2400,
    tagline: "Full-time chess coach. Explains as she plays.",
    bio: "Hana coaches juniors and club players across three time zones. She plays at full strength and talks about ideas, not insults.",
    avatar: { bg: "#284b63", skin: "#f1d5bd", hair: "bob", hairColor: "#111", shirt: "#c99b3c", extra: ["earring"], mouth: "smile", brows: "flat" },
    pace: 0.9,
    resigns: true,
    lines: {
      greet: ["Hi! Play your best and we'll talk after.", "Let's have a real game.", "Good luck. Think in plans, not moves."],
      botCapture: ["Taking the {piece}. Look at what it was defending.", "That trade favours my structure.", "Captured. Ask why it was possible."],
      userCapture: ["Good. That {piece} was overloaded.", "Correct capture.", "Nicely calculated."],
      botCheck: ["Check. Count your king's escape squares.", "Check, with tempo."],
      userCheck: ["A useful check, it gains time.", "Check. I'll find a square."],
      userBlunder: ["Before every move: checks, captures, threats.", "That loses material. Look again next time."],
      botBlunder: ["I missed that. Good for you.", "An inaccuracy from me. Punish it."],
      userGood: ["Excellent. That's the move.", "Very strong idea."],
      promotion: ["Promotion. Endgames reward patience.", "A passed pawn must be pushed."],
      botWin: ["Good game. Your middlegame plan is worth reviewing.", "Checkmate. Let's look at the critical moment."],
      botLoss: ["Very well played. I mean it.", "That was a strong game. Congratulations."],
      draw: ["A fair draw. Well defended.", "Draw. Solid play from both sides."],
      takeback: ["Sure. Try to find the better move.", "Okay. What else did you consider?"],
      longThink: ["Critical moment. Thinking.", "Let me calculate this properly."],
    },
  },
  {
    id: "oskar",
    name: "Oskar",
    elo: 2600,
    tagline: "Composer. Hears every game as music.",
    bio: "Oskar writes string quartets and plays chess with the same obsession for structure and surprise. Eccentric, warm and very strong.",
    avatar: { bg: "#62402d", skin: "#ead0b8", hair: "wavy", hairColor: "#c8c0b4", shirt: "#1d2330", extra: ["scarf"], mouth: "smirk", brows: "raised" },
    pace: 1.0,
    resigns: true,
    lines: {
      greet: ["Ah. A duet. Shall we begin in E minor?", "Welcome. Let's make something beautiful.", "The overture. Your move."],
      botCapture: ["The {piece} resolves. Cadence.", "A capture, sforzando.", "Taken, in tempo."],
      userCapture: ["A dissonance in my position.", "Ah, my {piece}. A rest in the score.", "You've changed key. Interesting."],
      botCheck: ["Check. Crescendo.", "Check. The brass enters."],
      userCheck: ["Check. A sudden forte.", "Mm. Syncopation."],
      userBlunder: ["A wrong note, I'm afraid.", "That bar doesn't scan."],
      botBlunder: ["I've played a flat. How embarrassing.", "A wrong note. The audience heard it."],
      userGood: ["Bravo. Genuinely.", "That's a phrase worth repeating."],
      promotion: ["Modulation to the queen.", "A new voice in the choir."],
      botWin: ["Finale. Thank you for the duet.", "The piece is finished. Applause for both."],
      botLoss: ["Magnificent. I'll be humming that for days.", "You conducted that beautifully."],
      draw: ["A perfect authentic cadence. A draw.", "Harmony. A draw."],
      takeback: ["Let's take that bar again.", "Da capo. Go on."],
      longThink: ["Listening to the position.", "Rehearsing a variation."],
    },
  },
  {
    id: "mira",
    name: "Mira",
    elo: 2800,
    tagline: "Fourteen-year-old prodigy. Says very little.",
    bio: "Mira has more opening theory memorised than most grandmasters and the conversational range of a cat. Her rating here is an estimate.",
    avatar: { bg: "#1f3a4a", skin: "#e9c4a4", hair: "long", hairColor: "#3b2416", shirt: "#7a2f2f", extra: ["hood"], mouth: "flat", brows: "flat" },
    pace: 0.7,
    resigns: true,
    lines: {
      greet: ["Hi.", "Okay. Go.", "…hello."],
      botCapture: ["Mm.", "Thanks.", "Taken."],
      userCapture: ["Oh.", "Huh. Okay.", "Fair."],
      botCheck: ["Check.", "Check. Your move."],
      userCheck: ["Hm.", "Okay."],
      userBlunder: ["That's losing.", "…you sure?"],
      botBlunder: ["Oops.", "That was bad."],
      userGood: ["Nice.", "Good move."],
      promotion: ["Queen.", "Promoting."],
      botWin: ["GG.", "Good game."],
      botLoss: ["Wow. GG.", "Okay, you're good."],
      draw: ["Draw. Okay.", "Fine."],
      takeback: ["Sure.", "Okay."],
      longThink: ["Wait.", "Thinking."],
    },
  },
  {
    id: "archivist",
    name: "The Archivist",
    elo: 3000,
    tagline: "Has seen every game ever recorded. Probably.",
    bio: "Nobody knows where The Archivist came from. It speaks in references to games from centuries past and rarely makes a mistake. Rating is an estimate.",
    avatar: { bg: "#2a2622", skin: "#d8c4a8", hair: "none", hairColor: "#000", shirt: "#4a3423", extra: ["hood", "roundGlasses"], mouth: "flat", brows: "flat" },
    pace: 1.1,
    resigns: true,
    lines: {
      greet: ["Another game for the record. Proceed.", "I have seen this opening four million times. Begin.", "Welcome to the archive."],
      botCapture: ["Recorded.", "The {piece} is filed away.", "As in Vienna, 1873."],
      userCapture: ["An entry for your file.", "Noted. A rare line.", "Unusual. I shall remember it."],
      botCheck: ["Check. Precedent exists.", "Check."],
      userCheck: ["Check. Catalogued.", "A familiar pattern."],
      userBlunder: ["That move has a long and unhappy history.", "Ah. Rotterdam, 1952. It did not end well."],
      botBlunder: ["An anomaly. I shall correct the index.", "Even archives contain errors."],
      userGood: ["A move worthy of the collection.", "Remarkable. Few have found that."],
      promotion: ["A queen. As foretold.", "Promotion, recorded."],
      botWin: ["The game is entered into the record.", "Concluded. Thank you for your contribution."],
      botLoss: ["A new entry. You have earned a page.", "I will study this one for some time."],
      draw: ["A draw. The record is balanced.", "Equal. Archived."],
      takeback: ["The record may be amended. Once.", "Revision noted."],
      longThink: ["Searching the stacks.", "Retrieving precedents."],
    },
  },
];

export function botById(id: string): Bot | undefined {
  return BOTS.find((b) => b.id === id);
}

export function isEstimate(elo: number): boolean {
  return elo < MAIA_MIN || elo > MAIA_MAX;
}

export function ratingLabel(elo: number): string {
  return isEstimate(elo) ? `~${elo}` : `${elo}`;
}

const PIECE_NAMES: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
export function pieceName(c: string | undefined): string {
  return (c && PIECE_NAMES[c]) || "piece";
}

/**
 * Picks a line for an event without repeating within the game, and
 * avoiding lines used in the last few games with this bot.
 */
export class ChatPicker {
  private used = new Set<string>();
  /**
   * `recent` lists lines said in earlier games, newest first. A line never
   * repeats within a game; across games, unused lines come first, then the
   * ones said longest ago.
   */
  private recent: string[];
  constructor(private bot: Bot, recent: Iterable<string> = [], private rng: () => number = Math.random) {
    this.recent = [...recent];
  }

  /** The chosen line with placeholders left in. */
  pickRaw(ev: ChatEvent): string | null {
    const pool = this.bot.lines[ev] ?? [];
    const unused = pool.filter((l) => !this.used.has(l));
    if (!unused.length) return null; // stay quiet rather than repeat
    const fresh = unused.filter((l) => !this.recent.includes(l));
    let line: string;
    if (fresh.length) line = fresh[Math.floor(this.rng() * fresh.length)];
    else line = unused.reduce((a, b) => (this.recent.indexOf(b) > this.recent.indexOf(a) ? b : a)); // said longest ago
    this.used.add(line);
    return line;
  }

  pick(ev: ChatEvent, vars: Record<string, string> = {}): string | null {
    const line = this.pickRaw(ev);
    return line === null ? null : line.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
  }

  usedLines(): string[] {
    return [...this.used];
  }
}
