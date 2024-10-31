import azure.functions as func
import logging
import json
import uuid
import requests
import os
import time
from openai import AzureOpenAI
from azure.cosmos import CosmosClient
from azure.cosmos.exceptions import CosmosHttpResponseError

# Creating ProxyObjects for both player and prompt (similar to Week 4 lab)
MyCosmos = CosmosClient.from_connection_string(os.environ['AzureCosmosDBConnectionString'])
PlayerHuggersDBProxy = MyCosmos.get_database_client(os.environ['DatabaseName'])
PlayerContainerProxy = PlayerHuggersDBProxy.get_container_client(os.environ['PlayerContainerName'])
PromptHuggersDBProxy = MyCosmos.get_database_client(os.environ['DatabaseName'])
PromptContainerProxy = PromptHuggersDBProxy.get_container_client(os.environ['PromptContainerName'])

app = func.FunctionApp(http_auth_level=func.AuthLevel.FUNCTION)

# Created whilst making functions, not required for CW1

# @app.route(route="QuiplashCW1")
# def QuiplashCW1(req: func.HttpRequest) -> func.HttpResponse:
#     logging.info('Python HTTP trigger function processed a request.')

#     name = req.params.get('name')
#     if not name:
#         try:
#             req_body = req.get_json()
#         except ValueError:
#             pass
#         else:
#             name = req_body.get('name')

#     if name:
#         return func.HttpResponse(f"Hello, {name}. This HTTP triggered function executed successfully.")
#     else:
#         return func.HttpResponse(
#              "This HTTP triggered function executed successfully. Pass a name in the query string or in the request body for a personalized response.",
#              status_code=200
#         )

@app.route(route="player/register", auth_level=func.AuthLevel.FUNCTION, methods=["POST"])
def RegisterPlayer(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/player/register" request.')

    # Assuming it's well-formed, extracting the JSON input
    req_body = req.get_json()
    username = req_body.get('username')
    password = req_body.get('password')

    # Validation checks for username and password
    if len(username) < 5 or len(username) > 15:
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Username less than 5 characters or more than 15 characters"  }),
            mimetype="application/json"
        )
    if len(password) < 8 or len(password) > 15:
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Password less than 8 characters or more than 15 characters"  }),
            mimetype="application/json"
        )

    # Existing username validation in CosmosDB
    try:
        query = f"SELECT * FROM c WHERE c.username = @username"
        params = [{"name": "@username", "value": username}]
        # Checks if any of the documents already exist
        user_exists = list(PlayerContainerProxy.query_items(query=query, parameters=params, enable_cross_partition_query=True))
        
        if user_exists:
            return func.HttpResponse(
                body=json.dumps({"result": False, "msg": "Username already exists" }),
                mimetype="application/json"
            )
        
        # Register the player into the database given they passed the validaiton checks
        player_document = {
            "id": str(uuid.uuid4()),
            "username": username,
            "password": password,
            "games_played": 0,
            "total_score": 0
        }
        
        PlayerContainerProxy.create_item(body=player_document)
        
        # Successfully registered (status codes for good practice lol)
        return func.HttpResponse(
            body=json.dumps({"result" : True, "msg": "OK" }),
            headers={"mimetype": "application/json"},
            status_code=200
        )
    
    except CosmosHttpResponseError as e:
        logging.error(f"Cosmos DB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "CosmosDB error, unable to register player"}),
            mimetype="application/json",
            status_code=500
        )

@app.route(route="player/login", auth_level=func.AuthLevel.FUNCTION, methods=["GET"])
def LoginPlayer(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/player/login" request.')

    # Assuming it's well-formed, extracting the query parameters
    username = req.params.get('username')
    password = req.params.get('password')

    try:
        # Must be an existing user with the correct password to login
        query = "SELECT * FROM c WHERE c.username = @username"
        params = [{"name": "@username", "value": username}]
        user_data = list(PlayerContainerProxy.query_items(query=query, parameters=params, enable_cross_partition_query=True))
        
        # If user is found
        if user_data:
            corresponding_password = user_data[0].get('password')
            if corresponding_password == password:
                return func.HttpResponse(
                    body=json.dumps({"result": True , "msg" : "OK"}),
                    mimetype="application/json",
                    status_code=200
                )
            else:
                # Incorrect password
                return func.HttpResponse(
                    body=json.dumps({"result": False, "msg": "Username or password incorrect"}),
                    mimetype="application/json",
                    status_code=200
                )
        
        # Username not found
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Username or password incorrect"}),
            mimetype="application/json",
            status_code=200
        )
    
    except CosmosHttpResponseError as e:
        logging.error(f"Cosmos DB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "CosmosDB error, unable to login"}),
            mimetype="application/json",
            status_code=500
        )

@app.route(route="player/update/", auth_level=func.AuthLevel.FUNCTION, methods=["PUT"])
def UpdatePlayer(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/player/update/" request.')

    # Assuming it's well-formed, extracting the JSON input
    req_body = req.get_json()
    username = req_body.get('username')
    add_to_games_played = req_body.get('add_to_games_played')
    add_to_score = req_body.get('add_to_score')

    # Check if no changes are requested (not sure if needed, but added for extra validation)
    if add_to_games_played == 0 and add_to_score == 0:
        return func.HttpResponse(
            body=json.dumps({"result" : True, "msg": "OK" }),
            mimetype="application/json",
            status_code=200
        )

    try:
        # Check if the player exists
        query = "SELECT * FROM c WHERE c.username = @username"
        params = [{"name": "@username", "value": username}]
        player_items = list(PlayerContainerProxy.query_items(query=query, parameters=params, enable_cross_partition_query=True))
        
        if not player_items:
            return func.HttpResponse(
                body=json.dumps({"result": False, "msg": "Player does not exist" }),
                mimetype="application/json",
                status_code=200
            )

        # Player exists, update values
        player = player_items[0]
        player['games_played'] += add_to_games_played
        player['total_score'] += add_to_score

        # Then update player document in CosmosDB (proxy objects are so much better!)
        PlayerContainerProxy.replace_item(item=player['id'], body=player)

        return func.HttpResponse(
            body=json.dumps({"result" : True, "msg": "OK" }),
            mimetype="application/json",
            status_code=200
        )

    except CosmosHttpResponseError as e:
        logging.error(f"Cosmos DB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "CosmosDB error, unable to update player"}),
            mimetype="application/json",
            status_code=500
        )

@app.route(route="prompt/create", auth_level=func.AuthLevel.FUNCTION, methods=["POST"])
def CreatePrompt(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/prompt/create" request.')

    # Supported languages for Quiplash
    supported_languages = ["en", "ga", "es", "hi", "zh-Hans", "pl"]

    # Assuming it's well-formed, extracting the JSON input
    req_body = req.get_json()
    text = req_body.get('text')
    username = req_body.get('username')

    # Check prompt length (must be between 20 and 100 characters)
    if len(text) < 20 or len(text) > 100:
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Prompt less than 20 characters or more than 100 characters"  }),
            mimetype="application/json",
            status_code=400
        )

    # Check if player exists in CosmosDB
    player_query = "SELECT * FROM c WHERE c.username = @username"
    params = [{"name": "@username", "value": username}]
    player_exists = list(PlayerContainerProxy.query_items(query=player_query, parameters=params, enable_cross_partition_query=True))
    
    if not player_exists:
        return func.HttpResponse(
            body=json.dumps({"result" : False, "msg": "Player does not exist"}),
            mimetype="application/json",
            status_code=404
        )
    
    # Key and endpoint for Azure translation
    key = os.getenv("TranslationKey")
    endpoint = os.getenv("TranslationEndpoint")
    location = "uksouth"

    # Detect language using a different endpoint and structure
    detect_url = f"{endpoint}/detect?api-version=3.0"
    headers = {
        'Ocp-Apim-Subscription-Key': key,
        'Ocp-Apim-Subscription-Region': location,
        'Content-type': 'application/json',
        'X-ClientTraceId': str(uuid.uuid4()) # Apparently CosmosDB doesn't auto-gen?
    }

    body = [{'text': text}]

    try:
        detect_response = requests.post(detect_url, headers=headers, json=body)
        detect_response.raise_for_status()
        detected_info = detect_response.json()[0]
        detected_language = detected_info['language']
        confidence = detected_info['score']

        # Check for unsupported language
        if detected_language not in supported_languages or confidence < 0.2:
            return func.HttpResponse(
                body=json.dumps({"result": False, "msg": "Unsupported language"}),
                mimetype="application/json",
                status_code=400
            )
    except requests.exceptions.RequestException as e:
        logging.error(f"Language detection using Azure translation API error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Error connecting to Language Detection Service"}),
            mimetype="application/json",
            status_code=500
        )
    
    # Proceed with translation (hurrah, it was detected!)
    translate_url = f"{endpoint}/translate"
    params = {
        'api-version': '3.0',
        'from': detected_language,
        'to': [lang for lang in supported_languages if lang != detected_language]
    }
    
    # Send translation request
    try:
        translation_response = requests.post(translate_url, params=params, headers=headers, json=body)
        translation_response.raise_for_status()
        response = translation_response.json()
    except requests.exceptions.RequestException as e:
        logging.error(f"Translation Azure translation API error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Error connecting to Translation Service"}),
            mimetype="application/json",
            status_code=500
        )

    # Collect translations into a list for the response (with original text, but not twice)
    collected_translations = [{'language': 'en', 'text': text}]
    for translation in response[0]['translations']:
        collected_translations.append({
            'language': translation['to'],
            'text': translation['text']
        })

    # Prepare the prompt document
    prompt_document = {
        "id": str(uuid.uuid4()), # Again, really CosmosDB?
        "username": username,
        "texts": collected_translations
    }

    # Insert the prompt document into CosmosDB
    try:
        created_item = PromptContainerProxy.create_item(body=prompt_document)
    except CosmosHttpResponseError as e:
        logging.error(f"Cosmos DB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "CosmosDB error, unable to create prompt"}),
            mimetype="application/json",
            status_code=500
        )
    
    # Successful prompt creation response (assuming translations don't need to be outputted)
    return func.HttpResponse(
        body=json.dumps({"result" : True, "msg": "OK" }),
        mimetype="application/json",
        status_code=200
    )

    # Thought the specification asked for two messages but only one is allowed, so tried to break it down
    # return func.HttpResponse(
    #     body=json.dumps({
    #         "confirmation": {"result": True, "msg": "OK"},
    #         "data": {
    #             "id": created_item['id'],
    #             "username": username,
    #             "texts": collected_translations
    #         }
    #     }),
    #     mimetype="application/json",
    #     status_code=200
    # )

@app.route(route="prompt/suggest", auth_level=func.AuthLevel.FUNCTION, methods=["POST"])
def SuggestPrompt(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/prompt/suggest" request.')

    # Initialize the Azure OpenAI client
    client = AzureOpenAI(
    api_key=os.getenv("OAIKey"),
    api_version="2024-02-01",
    azure_endpoint=os.getenv("OAIEndpoint")
    )

    # Assuming it's well-formed, extracting the JSON input
    req_body = req.get_json()
    keyword = req_body.get('keyword')

    # Not required, but good validation check in case OpenAI doesn't include it (because it's not perfect)
    if not keyword or not isinstance(keyword, str):
        return func.HttpResponse(
            body=json.dumps({"suggestion" : "Cannot generate suggestion" }),
            mimetype="application/json",
            status_code=400
        )
    
    prompt_text = f"Create a fun and engaging Quiplash prompt (between 20 to 100 characters) that includes the word '{keyword}'."
    deployment_name = "comp3207-pjk1g22-openai-deployment"

    max_attempts = 3
    initial_backoff_time = 10

    for attempt in range(max_attempts):
        try:
            # Call Azure OpenAI API (according to QuickStart guides)
            response = client.completions.create(
                model=deployment_name,
                prompt=prompt_text,
                max_tokens=10
            )

            # Extract and validate suggestion
            suggestion_text = response.choices[0].text.strip()
            if 20 <= len(suggestion_text) <= 100 and keyword.lower() in suggestion_text.lower():
                return func.HttpResponse(
                    body=json.dumps({"suggestion": suggestion_text}),
                    mimetype="application/json",
                    status_code=200
                )

        # Exponential backoff because I was getting 429 Too Many Requests
        except Exception as e:
            logging.error(f"Attempt {attempt + 1} - Azure OpenAI API Error: {e}")
            if "429" in str(e):
                time.sleep(initial_backoff_time * (2 ** attempt))
            else:
                return func.HttpResponse(
                    body=json.dumps({"result": False, "msg": "Error with the Azure OpenAI service."}),
                    mimetype="application/json",
                    status_code=500
                )

    # Return fallback if no valid suggestion is generated
    return func.HttpResponse(
        body=json.dumps({"suggestion": "Cannot generate suggestion"}),
        mimetype="application/json",
        status_code=200
    )

@app.route(route="prompt/delete", auth_level=func.AuthLevel.FUNCTION, methods=["POST"])
def DeletePrompt(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/prompt/delete" request.')

    # Assuming it's well-formed, extracting the JSON input
    req_body = req.get_json()
    username = req_body.get('player')

    try:
        # Finding prompts in CosmosDB database
        query = "SELECT * FROM c WHERE c.username = @username"
        params = [{"name": "@username", "value": username}]
        prompts_to_delete = list(PromptContainerProxy.query_items(query=query, parameters=params, enable_cross_partition_query=True))

        # Delete each prompt found
        for prompt in prompts_to_delete:
            PromptContainerProxy.delete_item(item=prompt['id'], partition_key=prompt['username'])

        delete_count = len(prompts_to_delete)

        # Return response with the count of deleted prompts
        return func.HttpResponse(
            body=json.dumps({"result": True, "msg": f"{delete_count} prompts deleted"}),
            mimetype="application/json",
            status_code=200
        )

    except CosmosHttpResponseError as e:
        logging.error(f"CosmosDB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Error deleting prompts"}),
            mimetype="application/json",
            status_code=500
        )

@app.route(route="utils/get", auth_level=func.AuthLevel.FUNCTION, methods=["GET"])
def GetUtils(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a "/utils/get" request.')

    # Assuming it's well-formed, extracting the query parameters
    players = req.params.get('players')
    langcode = req.params.get('language')

    # Parse players into a list just in case multiple usernames are given
    username_list = players.split(',') if players else []

    result_prompts = []

    try:
        # Using IN clause to filter for multiple usernames
        query = "SELECT * FROM c WHERE ARRAY_CONTAINS(@players, c.username)"
        params = [{"name": "@players", "value": username_list}]
        prompts = list(PromptContainerProxy.query_items(query=query, parameters=params, enable_cross_partition_query=True))

        # Iterate over prompts to find matching ones
        for prompt in prompts:
            for text_entry in prompt['texts']:
                if text_entry['language'] == langcode:
                    result_prompts.append({"id": prompt['id'] , "text" : text_entry['text'] , "username" : prompt['username']})

        # Resulting prompts with specific langcode from username/s
        return func.HttpResponse(
            body=json.dumps(result_prompts),
            mimetype="application/json",
            status_code=200
        )

    except CosmosHttpResponseError as e:
        logging.error(f"CosmosDB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Database query error with /utils/get"}),
            mimetype="application/json",
            status_code=500
        )

@app.route(route="utils/podium", auth_level=func.AuthLevel.FUNCTION, methods=["GET"])
def PodiumUtils(req: func.HttpRequest) -> func.HttpResponse:
    logging.info('Python HTTP trigger function processed a /utils/podium request.')

    try:
        # Query to get players with at least one game played
        query = "SELECT * FROM c WHERE c.games_played > 0"
        initial_players = list(PlayerContainerProxy.query_items(query=query, enable_cross_partition_query=True))

        # Calculate ppgr for each player and filter out those with ppgr < 2
        player_values = [
            {
                **player,
                "ppgr": player["total_score"] / player["games_played"] if player["games_played"] > 0 else 0
            }
            for player in initial_players
        ]
        player_values = [player for player in player_values if player["ppgr"] >= 2]

        # Sort players by ppgr (descending), games_played (ascending), and username (alphabetically)
        sorted_players = sorted(
            player_values,
            key=lambda p: (-p["ppgr"], p["games_played"], p["username"])
        )

        # Group players into podium positions
        podium = {"gold": [], "silver": [], "bronze": []}
        podium_ranks = ["gold", "silver", "bronze"]
        current_rank = 0

        # Populate the podium based on ppgr groups
        for player in sorted_players:
            # Check if we need to switch to the next rank due to ppgr change
            if current_rank < 3:
                # If this rank is empty or has the same ppgr, add the player to this rank
                if not podium[podium_ranks[current_rank]] or podium[podium_ranks[current_rank]][-1]["ppgr"] == player["ppgr"]:
                    podium[podium_ranks[current_rank]].append({
                        "username": player["username"],
                        "games_played": player["games_played"],
                        "total_score": player["total_score"],
                        "ppgr": player["ppgr"]  # Temporarily storing ppgr for sorting as it's easier to write, otherwise a headache!
                    })
                else:
                    # Move to the next rank if ppgr changes
                    current_rank += 1
                    if current_rank < 3:
                        podium[podium_ranks[current_rank]].append({
                            "username": player["username"],
                            "games_played": player["games_played"],
                            "total_score": player["total_score"],
                            "ppgr": player["ppgr"]  # Same reasoning as above (honestly, what a headache!)
                        })
            else:
                # All ranks are filled, no point adding more
                break

        # Remove ppgr from the final output for each podium position (empty lists are included)
        output_podium = {
            rank: [
                {k: v for k, v in player.items() if k != "ppgr"}
                for player in players
            ]
            for rank, players in podium.items()
        }

        return func.HttpResponse(
            body=json.dumps(output_podium),
            mimetype="application/json",
            status_code=200
        )

    except CosmosHttpResponseError as e:
        logging.error(f"CosmosDB error: {str(e)}")
        return func.HttpResponse(
            body=json.dumps({"result": False, "msg": "Database query error with /utils/podium"}),
            mimetype="application/json",
            status_code=500
        )