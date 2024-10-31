# comp3207-cw2-pjk1g22

It is a simple chat application written in Javascript, using the Express server framework, VueJS and Socket.IO.

## Setup

`gcloud init`
`npm install` - to install dependencies.
`gcloud app deploy` - defines the main script to start the app.
`npm run <name>` - to run a script.
`npm install` - used when listing all required packages and versions, enabling consistency. 

## Running

### Locally

Start the application using:

```
$ npm start
```

or 

```
$ node app.js
```

### Deploying to the cloud

`gcloud app deploy --version test`

- specifying the version is important.
- important for version control and easier rollbacks.
- traffic splitting for A/B testing.
- It prints out a summary of the deployment details in the terminal.

### CLI commands to run during deployment

`gcloud app instances list` - lists instances of current apps.

• service: Name of the service
• version.id: Unique identifier for version
• traffic_split: Percentage of traffic directed to this version
• last_deployed: Timestamp
• serving status: "serving" or "stopped"

### Inspecting your running application

`app instances ssh` - or the Web UI to connect to container.

### Debugging and interacting with your application

`docker container list` - the containers that make up your application.

`docker exec -it [containerID] /bin/bash` - the container that host your node application.

### Accessing deployed application

To view your application in the web browser run:
`  $ gcloud app browse`

`gcloud app logs read` - shows the applications’ logs.

`gcloud app versions stop test` - don’t forget to shut it down.


### Creating API Access Credentials from Your Local Machine

1. Create a Service Account called test-speech

`gcloud iam service-accounts create test-speech`

2. Assign IAM Role to the Service Account:

`gcloud projects add-iam-policy-binding PROJECT_ID \ -- member="serviceAccount:test- speech@PROJECT_ID.iam.gserviceaccount.com” --role="roles/owner"`

- This grants the service account the Owner role for your project. *Replace PROJECT_ID with your actual Google Cloud project ID.

```
gcloud projects add-iam-policy-binding windy-forge-442812-v2 \
--member="serviceAccount:test-speech@windy-forge-442812-v2.iam.gserviceaccount.com" \
--role="roles/owner"
```

3. Create Service Account Key:

`gcloud iam service-accounts keys create FILENAME.json --iam-account=test-speech@PROJECT_ID.iam.gserviceaccount.com` - This generates a JSON key file named FILENAME.json.

4. Use the Credentials in Your Application:

- Set the following environment variable:

`export GOOGLE_APPLICATION_CREDENTIALS=FILENAME.json`

- Use your credentials file the application can authenticate with the API.

### GAE Traffic Splitting

• Deploy Both Versions
– You might have two separate app.yaml files,
– Or you could have different version running

`gcloud app deploy app-v1.yaml --version v1`
`gcloud app deploy app-v2.yaml --version v2`

• Split Traffic

`gcloud app services set-traffic default --splits v1=0.8,v2=0.2`



