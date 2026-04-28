const https = require('https');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const CHECK_INTERVAL = 60000;

console.log('🤖 Jha Ji Bot Started!');
console.log('⏰ Checking meetings every 60 seconds...');

function checkMeetings() {
  console.log('📅 Checking upcoming meetings...');
  
  const options = {
    hostname: SUPABASE_URL.replace('https://', ''),
    path: '/rest/v1/meeting_preferences?auto_join=eq.true',
    method: 'GET',
    headers: {
      'apikey': SUPABASE_KEY,
      'Authorization': `Bearer ${SUPABASE_KEY}`
    }
  };

  const req = https.request(options, (res) => {
    let data = '';
    res.on('data', (chunk) => { data += chunk; });
    res.on('end', () => {
      try {
        const meetings = JSON.parse(data);
        console.log(`Found ${meetings.length} meetings to monitor`);
        
        meetings.forEach(meeting => {
          const meetingTime = new Date(meeting.meeting_time);
          const now = new Date();
          const diff = meetingTime - now;
          
          if (diff > 0 && diff < 600000) {
            console.log(`⚡ Meeting starting soon: ${meeting.title}`);
            notifyApp(meeting);
          }
          
          if (diff <= 0 && diff > -60000) {
            console.log(`🎯 Meeting starting NOW: ${meeting.title}`);
            joinMeeting(meeting);
          }
        });
      } catch(e) {
        console.log('No meetings found or error:', e.message);
      }
    });
  });
  
  req.on('error', (e) => {
    console.log('Error checking meetings:', e.message);
  });
  
  req.end();
}

function notifyApp(meeting) {
  console.log(`🔔 Sending notification for: ${meeting.title}`);
}

function joinMeeting(meeting) {
  console.log(`🚀 Auto-joining: ${meeting.title}`);
  console.log(`🔗 Meeting URL: ${meeting.meeting_url}`);
}

checkMeetings();
setInterval(checkMeetings, CHECK_INTERVAL);

const http = require('http');
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('Jha Ji Bot is Running! 🤖');
}).listen(process.env.PORT || 3000);
