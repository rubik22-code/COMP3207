var socket = null;

//Prepare game
var app = new Vue({
    el: '#game',
    data: {
        connected: false,
        messages: [],
        chatmessage: '',
        username: '',
        password: '',
        // User can be in either role
        role: '',
        players: [],
        audienceMembers: [],
        // Registration and login phase
        registrationSuccess: '',
        loginFailed: '',
        registrationFailed: '',
        // Prompt submission
        newPrompt: '',
        promptFail: '',
        promptSuccess: '',
        // Answering phase
        promptsToAnswer: [],
        currentPromptIndex: 0,
        currentPrompt: '',
        answerText: '',
        // Voting phase
        votingPrompt: null,
        chosenAnswer: null,
        voted: false,
        gameState: 'waiting',
        // Whether user has admin role
        adminUsername: null,
        errorMsg: '',
        // To handle rounds
        roundNumber: 1,
        roundResults: [],
        playerScores: {},
        // Global messages to set and clear
        infoMessage: '',
        // For prompt submission to appear if audience member joined late
        canSubmitPrompt: false
    },
    computed: {
        nextButtonText() {
            if (this.gameState === 'waiting') return "Start Game";
            else if (this.gameState === 'promptSubmission') return "Move to Answer Phase";
            else if (this.gameState === 'answerSubmission') return "Start Voting";
            else if (this.gameState === 'voting') return "Show Results";
            else if (this.gameState === 'results') {
                if (this.roundNumber < 3) return "Next Round";
                else return "End Game";
            }
            return "Next";
        }
    }, 
    mounted: function() {
        connect(); 
    },
    methods: {
        handleChat(message) {
            if(this.messages.length + 1 > 10) {
                this.messages.pop();
            }
            this.messages.unshift(message);
        },
        chat() {
            socket.emit('chat', { username: this.username, text: this.chatmessage });
            this.chatmessage = '';
        },
        register() {
            this.registrationFailed = '';
            socket.emit('register', {
                username: this.username,
                password: this.password
            });
        },
        login() {
            this.loginError = '';
            socket.emit('login', {
                username: this.username,
                password: this.password
            });
        },
        submitPrompt() {
            this.promptFail = '';
            this.promptSuccess = '';
            if (this.newPrompt.length < 20 || this.newPrompt.length > 100) {
                this.promptFail = 'Your prompt must be between 20 and 100 characters.';
                return;
            }
            socket.emit('prompt', { text: this.newPrompt });
            this.newPrompt = '';
            this.infoMessage = '';
        },
        handleRegistrationFail(msg) {
            this.registrationFailed = msg;
        },
        handleLoginFail(msg) {
            this.loginFailed = msg;
        },
        handleLoginSuccess(data) {
            this.role = data.role;
            this.username = data.username;
            this.gameState = data.gameState;
            alert('You are logged in! You have been allocated as a ' + this.role + '.');
            console.log(`User logged in: ${this.username} as ${this.role}`);
        },        
        handlePrompt(data) {
            if (data.success) {
                this.promptSuccess = 'Prompt submitted!';
            } else {
                this.promptFail = data.message;
            }
        },
        handleReceivePrompts(data) {
            this.promptsToAnswer = data.prompts;
            this.currentPromptIndex = 0;
            this.showNextPrompt();
        },        
        showNextPrompt() {
            if (this.currentPromptIndex < this.promptsToAnswer.length) {
              const current = this.promptsToAnswer[this.currentPromptIndex];
              this.currentPrompt = current;
              this.answerText = '';
            } else {
              this.currentPrompt = null;
              socket.emit('answersCompleted'); 
            }
        },
        submitAnswer() {
            if (this.answerText.trim() === '') {
                alert('Please enter an answer.');
                return;
            }
            socket.emit('answer', {
                promptId: this.currentPrompt.id,
                answer: this.answerText
            });
            this.currentPromptIndex++;
            this.showNextPrompt();
        },
        updateGameState(state) {
            this.players = state.players;
            this.audienceMembers = state.audienceMembers;
            this.adminUsername = state.adminUsername;
        },
        handleVotingPrompt(data) {
            this.votingPrompt = data;
            this.chosenAnswer = null;
            this.voted = false; 
            const authors = [data.answer1.username, data.answer2.username];
        },                     
        submitVote(chosenAnswer) {
            if (!this.votingPrompt) return;
            socket.emit('vote', {
                promptId: this.votingPrompt.promptId,
                chosenAnswer: chosenAnswer
            });
            this.voted = true; 
        },
        advanceGame() {
            this.infoMessage = '';
            this.errorMsg = '';
            socket.emit('advance');
        },
        resetClientStateForNewRound() {
            this.promptFail = '';
            this.promptSuccess = '';
            this.newPrompt = '';
            this.currentPrompt = null;
            this.answerText = '';
            this.votingPrompt = null;
            this.voted = false;
        },
    }
});

function connect() {
    //Prepare web socket
    socket = io();

    //Connect
    socket.on('connect', function() {
        //Set connected state to true
        app.connected = true;
    });

    //Handle connection error
    socket.on('connect_error', function(message) {
        alert('Unable to connect: ' + message);
    });

    //Handle disconnection
    socket.on('disconnect', function() {
        alert('Disconnected');
        app.connected = false;
    });

    //Handle incoming chat message
    socket.on('chat', function(msg) {
        app.messages.unshift(msg);
    });

    socket.on('registrationFailed', function(msg) {
        app.handleRegistrationFail(msg);
    });

    socket.on('registrationSuccess', function(msg) {
        app.registrationFailed = '';
        app.loginFailed = '';
    });      

    socket.on('loginFailed', function(msg) {
        app.handleLoginFail(msg);
    });

    socket.on('loginSuccess', function(data) {
        app.handleLoginSuccess(data);
    });

    socket.on('promptResponse', function(data) {
        app.handlePrompt(data)
    });

    socket.on('receivePrompts', function(data) {
        app.handleReceivePrompts(data);
    });
    
    socket.on('votingPrompt', function(data) {
        app.handleVotingPrompt(data);
    });
    
    socket.on('roundResults', function(data) {
        app.roundResults = data.votingResults;
        app.playerScores = data.playerScores;
    }); 

    socket.on('updateState', function (state) {
        app.players = state.players;
        app.audienceMembers = state.audienceMembers;
        app.adminUsername = state.adminUsername;
        app.roundNumber = state.roundNumber;
    });

    socket.on('gameStateChanged', function (data) {
        app.gameState = data.gameState;
        if (data.roundNumber !== undefined) {
            app.roundNumber = data.roundNumber;
        }
        if (data.gameState === 'promptSubmission') {
            app.resetClientStateForNewRound();
            if (app.roundNumber === 1) {
                app.infoMessage = "The game has started! You can submit your prompts now until the answer phase begins.";
            } else {
                app.infoMessage = "Submit your prompts now until the answer phase begins!";
            }
        } else {
            app.infoMessage = '';
        }
    });        

    socket.on('errorMsg', function(msg) {
        app.errorMsg = msg;
    });

    socket.on('finalScores', function(scores) {
    app.playerScores = scores;
    app.gameState = 'gameOver';
    }); 

    socket.on('registrationSuccess', function(msg) {
        app.registrationFailed = '';
        app.loginFailed = '';
        app.registrationSuccess = msg;
    });

    socket.on('enablePromptSubmission', () => {
        app.canSubmitPrompt = true;
    });
}

  