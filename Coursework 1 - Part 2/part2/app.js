'use strict';

//Set up express
const express = require('express');
const app = express();

//Setup Axios to make HTTP requests to the backend Azure Functions
const axios = require('axios');

//Setup socket.io
const server = require('http').Server(app);
const io = require('socket.io')(server);

//Setup static page handling
app.set('view engine', 'ejs');
app.use('/static', express.static('public'));

//Handle client interface on /
app.get('/', (req, res) => {
  res.render('client');
});
//Handle display interface on /display
app.get('/display', (req, res) => {
  res.render('display');
});

// URL of the backend API
// const BACKEND_ENDPOINT = process.env.BACKEND || 'http://localhost:7071';

// URL of the testing suite backend API (different port number?)
const BACKEND_ENDPOINT = process.env.BACKEND || 'http://localhost:8181';

// Server state variables:

let connectedSocketClients = [];
let players = [];
let audienceMembers = [];
let adminUsername = null;
// Submit prompt phase
let gamePrompts = []; // For the current game only
let gameState = 'waiting'; // This could either be waiting, promptSubmission, answerSubmission, voting, results or gameOver
// Answering prompt phase
let promptsToAnswer = {}; // Key: player username, value: array of prompts assigned to the player
let playerAnswers = {}; // Key: player username, value: array of answers
// Voting phase
let votingPrompts = [];
let currentVotingPromptIndex = 0;
let roundNumber = 1; // Start at round 1
const TOTAL_ROUNDS = 3; // We have 3 rounds total
// Scoring
let playerScores = {};

let votingTimer = null;
let votesReceived = {}; // Key: promptId, value: array or map of votes

//Start the server
function startServer() {
    const PORT = process.env.PORT || 8080;
    server.listen(PORT, () => {
        console.log(`Server listening on port ${PORT}`);
    });
}

// Functions to transition states for promptSubmission
function startPrompts() {
  gameState = 'promptSubmission';
  io.emit('gameStateChanged', { gameState: 'promptSubmission', roundNumber: roundNumber });
}
function endPrompts() {
  startAnswers();
}

// Functions to transition states for promptSubmission
function startAnswers() {
  gameState = 'answerSubmission';
  io.emit('gameStateChanged', { gameState: 'answerSubmission', roundNumber: roundNumber });
  getPromptsForGame().then(prompts => {
    assignPromptsToPlayers(prompts);
    sendPromptsToPlayers();

    setTimeout(() => {
      if (gameState === 'answerSubmission') {
        console.log('Answer phase ended due to timeout or admin ended it early.');
        endAnswers();
      }
    }, 30000);
  });
}
function endAnswers() {
  // Identifies the unanswered players
  const unansweredPlayers = players
      .map(p => p.username)
      .filter(username => !Object.keys(playerAnswers).includes(username));

  // Emits the unanswered players
  io.emit('roundResults', {
      votingResults: votingPrompts.map(prompt => ({
          promptText: prompt.promptText,
          answer1: {
              text: prompt.answers[0].text,
              username: prompt.answers[0].username,
              votes: prompt.result ? prompt.result.answer1Votes : 0
          },
          answer2: {
              text: prompt.answers[1].text,
              username: prompt.answers[1].username,
              votes: prompt.result ? prompt.result.answer2Votes : 0
          }
      })),
      playerScores: playerScores,
      answeredPlayers: Object.keys(playerAnswers),
      unansweredPlayers
  });
  startVotes();
}

// Functions to transition states for voting
function startVotes() {
  gameState = 'voting';
  io.emit('gameStateChanged', { gameState: 'voting', roundNumber: roundNumber });
  votingPrompts = prepareVotingPrompts();
  currentVotingPromptIndex = 0;
  if (votingPrompts.length > 0) {
    sendVotingPrompt(votingPrompts[currentVotingPromptIndex]);
  } else {
    // Nothing to vote on, so moves straight into the results phase
    startResults();
  }
}
function endVotes() {
  startResults();
}

// Functions to transition states for results
function startResults() {
  gameState = 'results';
  // Tallies the votes for all the prompts in the current round
  votingPrompts.forEach(prompt => {
    if (!prompt.result) {
      tallyVotesForPrompt(prompt.promptId);
    }
  });
  io.emit('gameStateChanged', { gameState: 'results', roundNumber: roundNumber });
  io.emit('roundResults', {
    votingResults: votingPrompts.map(prompt => ({
        promptText: prompt.promptText,
        answer1: {
            text: prompt.answers[0].text,
            username: prompt.answers[0].username,
            votes: prompt.result.answer1Votes
        },
        answer2: {
            text: prompt.answers[1].text,
            username: prompt.answers[1].username,
            votes: prompt.result.answer2Votes
        },
        nonVoters: prompt.result.nonVoters
    })),
    playerScores: playerScores,
    // Emits only the players who submitted answers
    answeredPlayers: Object.keys(playerAnswers),
    });
}
async function endResults() {
  // Either moves onto the next round or ends the game when 3 rounds have been met
  if (roundNumber < TOTAL_ROUNDS) {
    roundNumber++;
    resetRoundState();
    // Goes back to the promptSubmission phase for the next round
    startPrompts();
  } else {
    gameState = 'gameOver';
    io.emit('gameStateChanged', { gameState });
    io.emit('finalScores', playerScores);
    // Calls the /player/update and waits until scores are updated and only then podium will show
    await updatePlayerStatsInDB(); 
    try {
      const podiumResponse = await axios.get(`${BACKEND_ENDPOINT}/utils/podium`);
      const podiumData = podiumResponse.data;
      console.log('Fetched podium data:', podiumData);
      io.emit('podiumData', podiumData); 
    } catch (err) {
      console.error('Error fetching podium data:', err.message);
      io.emit('podiumData', { error: 'Unable to fetch podium data' }); 
    } 
  }
}

async function getPromptsForGame() {
  let apiPrompts = [];
  const language = 'en';
  // Current players
  const playerUsernames = players.map(player => player.username);
  try {
      // Converts ['admin','player1'] into 'admin,player1' so it can call /utils/get
      // const playersParam = playerUsernames.join(',');
      // GET request
      // const response = await axios.get(`${BACKEND_ENDPOINT}/utils/get`, {
      //   params: {
      //     players: playersParam,
      //     language: 'en'
      //   }
      // });
      
      // POST request for the test suite
      const response = await axios.post(`${BACKEND_ENDPOINT}/utils/get`, {
        players: playerUsernames,
        language: 'en'
      });      
      if (Array.isArray(response.data)) {
          apiPrompts = response.data.map(prompt => ({
              id: prompt.id,
              text: prompt.text,
              username: prompt.username
          }));
          console.log('Fetched prompts from API:', apiPrompts);
      } else {
          console.warn('API response is not an array:', response.data);
      }
  } catch (error) {
      console.error('Error fetching prompts from backend API:', error.message);
  }

  // Finding out if odd or even number of players to distribute prompts 
  const numPlayers = players.length;
  let totalPromptsNeeded;
  if (numPlayers % 2 === 0) {
      totalPromptsNeeded = numPlayers / 2;
  } else {
      totalPromptsNeeded = numPlayers;
  }

  // Half split is attemped but will prioritise game prompts
  let half = Math.floor(totalPromptsNeeded / 2);
  let sessionCount = Math.min(half, gamePrompts.length);
  // Balancing out with API prompts
  let remainingNeeded = totalPromptsNeeded - sessionCount;
  let apiCount = Math.min(remainingNeeded, apiPrompts.length);
  // Selects the prompts through shuffling
  const selectedGamePrompts = shuffleArray(gamePrompts).slice(0, sessionCount);
  const selectedApiPrompts = shuffleArray(apiPrompts).slice(0, apiCount);
  // Fallback to dummy prompts in case there's not enough in the API or game
  let combinedPrompts = selectedGamePrompts.concat(selectedApiPrompts);
  let stillNeeded = totalPromptsNeeded - combinedPrompts.length;
  if (stillNeeded > 0) {
    console.warn('Not enough session or API prompts, using dummy prompts...');
    for (let i = 1; i <= stillNeeded; i++) {
      combinedPrompts.push({
        id: `dummy-${i}`,
        text: `Dummy prompt ${i}`,
        username: 'system'
      });
    }
  }
  console.log('Final combined prompts:', combinedPrompts);
  return combinedPrompts;
}

function assignPromptsToPlayers(prompts) {
  promptsToAnswer = {};
  const shuffledPlayers = shuffleArray(players);

  if (shuffledPlayers.length % 2 === 0) {
      // For an even number of players, it will pair each player with 1 prompt
      for (let i = 0; i < prompts.length; i++) {
          const prompt = prompts[i];
          const player1 = shuffledPlayers[i * 2 % shuffledPlayers.length].username;
          const player2 = shuffledPlayers[(i * 2 + 1) % shuffledPlayers.length].username;

          promptsToAnswer[player1] = promptsToAnswer[player1] || [];
          promptsToAnswer[player1].push(prompt);

          promptsToAnswer[player2] = promptsToAnswer[player2] || [];
          promptsToAnswer[player2].push(prompt);
      }
  } else {
      // For an odd number of players, it will pair each player with 2 prompts
      let promptIndex = 0;
      for (const player of shuffledPlayers) {
          promptsToAnswer[player.username] = promptsToAnswer[player.username] || [];
          promptsToAnswer[player.username].push(prompts[promptIndex % prompts.length]);
          promptIndex++;
          promptsToAnswer[player.username].push(prompts[promptIndex % prompts.length]);
          promptIndex++;
      }
  }
}

// Helper function to shuffle array of prompts (was easier seperate it and just call it)
function shuffleArray(array) {
  return array.sort(() => Math.random() - 0.5);
}

function sendPromptsToPlayers() {
  players.forEach(player => {
      const playerPrompts = promptsToAnswer[player.username];
      if (playerPrompts) {
          console.log(`Sending prompts to player ${player.username}:`, playerPrompts);
          player.socket.emit('receivePrompts', { prompts: playerPrompts });
      }
  });
}

function prepareVotingPrompts() {
  let promptMap = {};
  for (const username in playerAnswers) {
    const userAnswers = playerAnswers[username];
    userAnswers.forEach(entry => {
      const promptId = entry.promptId;
      promptMap[promptId] = promptMap[promptId] || [];
      promptMap[promptId].push({ username: username, text: entry.answer });
    });
  }
  let prepared = [];
  for (const p in promptMap) {
    const answers = promptMap[p];
    if (answers.length === 2) {
      prepared.push({
        promptId: p,
        promptText: findPromptTextById(p),
        answers: answers,
        votes: []
      });
    }
  }
  return prepared;
}

function findPromptTextById(promptId) {
  for (const username in promptsToAnswer) {
    for (const promptObj of promptsToAnswer[username]) {
      if (promptObj.id === promptId) {
        return promptObj.text;
      }
    }
  }
  return '';
}

function sendVotingPrompt(votingPrompt) {
  io.emit('votingPrompt', {
    promptId: votingPrompt.promptId,
    promptText: votingPrompt.promptText,
    answer1: {
      text: votingPrompt.answers[0].text,
      username: votingPrompt.answers[0].username
    },
    answer2: {
      text: votingPrompt.answers[1].text,
      username: votingPrompt.answers[1].username
    }
  });
  // Timer for 30 seconds for the vote of this prompt, skips to results if times out
  votingTimer = setTimeout(() => {
      if (gameState === 'voting' && !allVotesCollectedForThisPrompt(votingPrompt.promptId)) {
          tallyVotesForPrompt(votingPrompt.promptId);
          showVotingResults(votingPrompt.promptId);
          currentVotingPromptIndex++;
          if (currentVotingPromptIndex < votingPrompts.length) {
              sendVotingPrompt(votingPrompts[currentVotingPromptIndex]);
          } else {
              startResults()
          }
      }
  }, 30000);
}

function updatePlayerScore(username, points) {
  playerScores[username] = (playerScores[username] || 0) + points;
}

async function updatePlayerStatsInDB() {
  for (const username in playerScores) {
    const scoreThisGame = playerScores[username];
    try {
      const response = await axios.put(`${BACKEND_ENDPOINT}/player/update`, {
        username: username,
        add_to_games_played: 1,
        add_to_score: scoreThisGame
      });
      if (response.data.result !== true) {
        console.warn(`Failed to update ${username}:`, response.data.msg);
      } else {
        console.log(`Successfully updated ${username} with games_played+1 and score+${scoreThisGame}`);
      }
    } catch (error) {
      console.error(`Error updating ${username}:`, error.message);
    }
  }
}

//Chat message
function handleChat(socket, data) {
  if (!data || !data.text || !data.username) return; 
  console.log(`Chat received from ${data.username}: ${data.text}`);
  io.emit('chat', data);
}

// Calling register player endpoint for the client
async function handleRegister(socket, data) {
  console.log('Calling endpoint /player/register to register user:', data.username);

  try {
    // POST request to the Azure Function
    const response = await axios.post(`${BACKEND_ENDPOINT}/player/register`, {
      username: data.username,
      password: data.password
    });

    // Logic to process the response from the Azure Function
    if (response.data.result === true) {
      console.log('Registration successful for user:', data.username);
      // Emit a separate event for registration success
      socket.emit('registrationSuccess', 'Registration successful! You can now login.');
    } else {
      // Unsuccesssful registration
      console.log('Registration failed for user:', data.username, ', Reason:', response.data.msg);
      socket.emit('registrationFailed', response.data.msg);

    }
  } catch (error) {
    console.error('User cannot be registered, refer to error logs:', error);
    socket.emit('registrationFailed', 'Registration failed when calling backend API.');
  }
}

// Calling login player endpoint for the client
async function handleLogin(socket, data) {
  console.log('Calling endpoint /player/login to login user:', data.username);

  try {
    // GET request to the Azure Function
    // const response = await axios.get(`${BACKEND_ENDPOINT}/player/login`, {
    //   params: {
    //     username: data.username,
    //     password: data.password
    //   }
    // });

    // POST for the purpose of the test suite
    const response = await axios.post(`${BACKEND_ENDPOINT}/player/login`, {
      username: data.username,
      password: data.password
    });

    // Logic to process the response from the Azure Function
    if (response.data.result === true) {
      console.log('Login successful for user:', data.username);

    // Validation check if user is already logged in
    const currentlyLoggedIn = players.some(player => player.username === data.username) ||
    audienceMembers.some(audience => audience.username === data.username);

    if (currentlyLoggedIn) {
      console.log('This user is currently logged in:', data.username);
      socket.emit('loginFailed', 'This user is currently logged in on another device.');
      return;
      }

      // User object
      const user = {
        username: data.username,
        socket: socket
      };

      // Logic to determine if admin based on username or first player
      let isAdmin = false;
      if (data.username === 'admin') {
          isAdmin = true;
      } else if (adminUsername === null && players.length === 0) {
          isAdmin = true;
      }
      if (gameState !== 'waiting') {
        audienceMembers.push(user);
        console.log(`Late joiner added to audience: ${data.username}`);
        socket.emit('loginSuccess', { role: 'audience', username: data.username, gameState });
        if (gameState === 'promptSubmission') {
          console.log(`Late joiner added during promptSubmission: ${data.username}`);
          socket.emit('enablePromptSubmission');
        }
      }
      else {
      if (players.length < 8) {
        players.push(user);
        playerScores[data.username] = 0;
        if (isAdmin && adminUsername === null) {
          adminUsername = data.username;
        }
        console.log(`New user has been added as a player! ${data.username}`);
        socket.emit('loginSuccess', { role: 'player', username: data.username });
      } else {
        audienceMembers.push(user);
        console.log(`New user has been added as a audience member! ${data.username}`);
        socket.emit('loginSuccess', { role: 'audience', username: data.username });
      }
      if (isAdmin && adminUsername === null) {
        adminUsername = data.username;
        console.log(`User ${data.username} is now the admin.`);
      }
    }
    updateAllClients();

    } else {
      console.log('Login failed for user:', data.username, ', Reason:', response.data.msg);
      socket.emit('loginFailed', response.data.msg);
    }
  } catch (error) {
    console.error('User cannot be logged in, refer to error logs:', error);
    socket.emit('loginFailed', 'Login failed when calling backend API.');
  }
}

// Calling create prompt endpoint for the client
async function handlePrompt(socket, data) {
  console.log('Calling endpoint /prompt/create to submit a new prompt from user:', getUsernameUsingSocket(socket));
  // Validation check for username existence
  const username = getUsernameUsingSocket(socket);
  if (!username) {
      socket.emit('promptResponse', { success: false, message: 'User either does not exist or is not logged in.' });
      return;
  }
  // Validation check for prompt length
  if (data.text.length < 20 || data.text.length > 100) {
      socket.emit('promptResponse', { success: false, message: 'Prompt must be between 20 and 100 characters.' });
      return;
  }
  // Try to submit the prompt to the backend API
  try {
      const response = await axios.post(`${BACKEND_ENDPOINT}/prompt/create`, {
          text: data.text,
          username: username
      });
      if (response.data.result === true) {
          console.log('Prompt submitted successfully for user:', username);
          socket.emit('promptResponse', { success: true });
          storePromptForCurrentGame(data.text, username);
          io.emit('promptListUpdate', {
            prompts: gamePrompts
          });          
      } else {
          console.log('Prompt submission failed for user:', username, ', Reason:', response.data.msg);
          socket.emit('promptResponse', { success: false, message: response.data.msg });
      }
  } catch (error) {
      console.error('Prompt submission failed for user:', username, ', refer to error logs:', error);
      socket.emit('promptResponse', { success: false, message: 'Prompt submission failed when calling backend API.' });
  }
}

// Calling utils get (for answers) endpoint for the client
function handleAnswer(socket, data) {
  const username = getUsernameUsingSocket(socket);
  if (!username) {
    socket.emit('answerResponse', { success: false, message: 'User not found or not logged in.' });
    return;
  }
  if (gameState !== 'answerSubmission') {
    socket.emit('answerResponse', { success: false, message: 'Not accepting answers at this time.' });
    return;
  }
  playerAnswers[username] = playerAnswers[username] || [];
  playerAnswers[username].push({ promptId: data.promptId, answer: data.answer });
  console.log('Player Answers so far:', playerAnswers);
  const totalAnswersReceived = Object.values(playerAnswers).flat().length;
  const totalPrompts = Object.values(promptsToAnswer).reduce((acc, val) => acc + val.length, 0);
  console.log(`Player ${username} answered promptId: "${data.promptId}" with answer: "${data.answer}"`);
  if (totalAnswersReceived === totalPrompts) {
    endAnswers(); 
  }
}

// Handling the voting phase from submit answer
function handleVote(socket, data) {
  const username = getUsernameUsingSocket(socket);
  if (!username) {
      socket.emit('voteResponse', { success: false, message: 'Not logged in.' });
      return;
  }
  if (gameState !== 'voting') {
      socket.emit('voteResponse', { success: false, message: 'Voting not active.' });
      return;
  }
  const prompt = votingPrompts.find(p => p.promptId === data.promptId);
  if (!prompt) {
      socket.emit('voteResponse', { success: false, message: 'Invalid promptId.' });
      return;
  }
  // Checks if the user authored the prompt or answers
  const authors = prompt.answers.map(a => a.username);
  if (authors.includes(username)) {
      socket.emit('voteResponse', { success: false, message: 'You cannot vote on your own prompt or answer.' });
      return;
  }
  // Checks if the user already voted on this prompt
  if (prompt.votes.some(v => v.voter === username)) {
      socket.emit('voteResponse', { success: false, message: 'You have already voted on this prompt.' });
      return;
  }
  // Records the vote
  prompt.votes.push({ voter: username, chosenAnswer: data.chosenAnswer });
  console.log(`Vote recorded: ${username} voted for answer ${data.chosenAnswer} on prompt ${data.promptId}`);

  if (allVotesCollectedForThisPrompt(data.promptId)) {
      tallyVotesForPrompt(data.promptId);
      showVotingResults(data.promptId);
      proceedToNextVotingPrompt();
  }
}

// Helper function to update the states of all the clients connected
function updateAllClients() {
  const state = {
    players: players.map(player => player.username),
    audienceMembers: audienceMembers.map(audience => audience.username),
    adminUsername: adminUsername,
    roundNumber: roundNumber
  };
  // The actual sending of the state (players, audience members) to clients
  io.emit('updateState', state);
}

function getUsernameUsingSocket(socket) {
  const user = players.find(player => player.socket === socket) ||
               audienceMembers.find(audience => audience.socket === socket);
  return user ? user.username : null;
}

function storePromptForCurrentGame(promptText, username) {
  gamePrompts.push({ text: promptText, username: username });
}

function proceedToNextVotingPrompt() {
  currentVotingPromptIndex++;
  if (currentVotingPromptIndex < votingPrompts.length) {
      sendVotingPrompt(votingPrompts[currentVotingPromptIndex]);
  } else if (votingPrompts.every(p => allVotesCollectedForThisPrompt(p.promptId))) {
      startResults()
  }
}

function allVotesCollectedForThisPrompt(promptId) {
  const prompt = votingPrompts.find(p => p.promptId === promptId);
  if (!prompt) return false;
  const authors = prompt.answers.map(a => a.username);
  // Checks for eligible voters
  const eligibleVotersCount = players.filter(player => !authors.includes(player.username)).length + audienceMembers.length;
  // Checks if we have received votes from all eligible voters
  return prompt.votes.length >= eligibleVotersCount;
}

function tallyVotesForPrompt(promptId) {
  const prompt = votingPrompts.find(p => p.promptId === promptId);
  if (!prompt) return;
  const answerTally = [0, 0];
  prompt.votes.forEach(v => {
      if (v.chosenAnswer === 1) answerTally[0]++;
      if (v.chosenAnswer === 2) answerTally[1]++;
  });

  const scoreFactor = 100 * roundNumber;
  const player1 = prompt.answers[0].username;
  const player2 = prompt.answers[1].username;
  updatePlayerScore(player1, answerTally[0] * scoreFactor);
  updatePlayerScore(player2, answerTally[1] * scoreFactor);

  prompt.result = {
      answer1Votes: answerTally[0],
      answer2Votes: answerTally[1],
      player1: player1,
      player2: player2
  };

  // Emits which players did not vote
  const allVoters = [...players.map(p => p.username), ...audienceMembers.map(a => a.username)];
  const voters = prompt.votes.map(v => v.voter);
  const nonVoters = allVoters.filter(voter => !voters.includes(voter));
  io.emit('votingResults', { ...prompt.result, nonVoters });
}

function showVotingResults(promptId) {
  const prompt = votingPrompts.find(p => p.promptId === promptId);
  if (!prompt || !prompt.result) return;
  io.emit('votingResults', {
      promptId: promptId,
      promptText: prompt.promptText,
      answer1: { text: prompt.answers[0].text, username: prompt.answers[0].username, votes: prompt.result.answer1Votes },
      answer2: { text: prompt.answers[1].text, username: prompt.answers[1].username, votes: prompt.result.answer2Votes }
  });
}

function resetRoundState() {
  gamePrompts = [];
  playerAnswers = {};
  promptsToAnswer = {};
  votingPrompts = [];
  currentVotingPromptIndex = 0;
  votesReceived = {};
}

//Handle new connection
io.on('connection', socket => { 
  console.log('New connection! Socket ID is:', socket.id);

  connectedSocketClients.push(socket);

  // Emit current state to the newly connected client
  const state = {
    players: players.map(player => player.username),
    audienceMembers: audienceMembers.map(audience => audience.username),
    adminUsername: adminUsername,
    roundNumber: roundNumber
  };
  socket.emit('updateState', state);
  console.log(`Emitted updateState to socket ${socket.id}:`, state);

  // Handle '/player/register' event
  socket.on('register', data => {
    handleRegister(socket, data);
  });

  // Handle '/player/login' event
  socket.on('login', data => {
    handleLogin(socket, data);
  });

  // Handle 'prompt/create' event
  socket.on('prompt', data => {
    handlePrompt(socket, data);
  });

  // Handle '/utils/get' event (answers)
  socket.on('answer', data => {
    handleAnswer(socket, data);
  });

  // Handle voting phase
  socket.on('vote', data => {
    handleVote(socket, data);
  });

  //Handle on chat message received
  socket.on('chat', (data) => {
    handleChat(socket, data);
  });  

  socket.on('advance', async () => {
    const username = getUsernameUsingSocket(socket);
    if (!username) {
        return; // Indicates the user isn't logged in
    }
    if (username !== 'admin' && username !== adminUsername) {
        socket.emit('errorMsg', 'Only admin can advance the game.');
        return;
    }
    if (gameState === 'waiting') {
      if (players.length < 3) {
        socket.emit('errorMsg', 'Need at least 3 players to start the game.');
        return;
      }
      startPrompts();
    } else if (gameState === 'promptSubmission') {
      endPrompts();
    } else if (gameState === 'answerSubmission') {
      endAnswers();
    } else if (gameState === 'voting') {
      endVotes();
    } else if (gameState === 'results') {
      await endResults();
    }
  });

  //Handle disconnection
  socket.on('disconnect', () => {
    console.log('Dropped connection');

    // Firstly remove the socket by filtering it out
    connectedSocketClients = connectedSocketClients.filter(client => client !== socket);
    // Then remove the user from players or audienceMembers by filtering it out
    players = players.filter(player => player.socket !== socket);
    audienceMembers = audienceMembers.filter(audience => audience.socket !== socket);
    // Lastly updating all clients so the new state is reflected on their end (to be implemented)
    updateAllClients();
  });
});

//Start server
if (module === require.main) {
  startServer();
}

module.exports = server;
