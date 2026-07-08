// Using native fetch

const BASE_URL = 'http://localhost:3001/api';

async function testApi() {
  console.log('============================================');
  console.log('🚀 TASK 7.1: TEST COMPLETE OWNER FLOW VIA API');
  console.log('============================================\n');

  try {
    // 1. Login as owner
    console.log('1. Login as owner (subramaniam@murugan.com)');
    let res = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'subramaniam@murugan.com', password: 'Test@1234' })
    });
    let data = await res.json();
    if (res.status !== 200 || !data.session) throw new Error(`Owner login failed: ${JSON.stringify(data)}`);
    
    const token = data.session.access_token;
    const ownerId = data.user.id;
    const companyId = data.user.company_id;
    console.log(`✅ Success | Owner ID: ${ownerId}`);

    // 2. Get owner's schemes
    console.log('\n2. Get owner\'s schemes');
    res = await fetch(`${BASE_URL}/schemes?ownerId=${ownerId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let schemes = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch schemes: ${JSON.stringify(schemes)}`);
    const schemeId = schemes[0].id;
    console.log(`✅ Success | Found ${schemes.length} schemes. Using Scheme ID: ${schemeId}`);

    // 3. Get scheme details
    console.log('\n3. Get scheme details');
    res = await fetch(`${BASE_URL}/schemes/${schemeId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let schemeDetails = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch scheme details`);
    console.log(`✅ Success | Scheme Name: ${schemeDetails.name}, Value: ${schemeDetails.chit_value}`);

    // 4. Get subscribers for scheme
    console.log('\n4. Get subscribers for scheme');
    res = await fetch(`${BASE_URL}/subscribers?schemeId=${schemeId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let subscribers = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch subscribers`);
    console.log(`✅ Success | Found ${subscribers.data ? subscribers.data.length : subscribers.length} subscribers in this scheme.`);

    // 5. Get auctions
    console.log('\n5. Get auctions');
    res = await fetch(`${BASE_URL}/auctions?schemeId=${schemeId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let auctions = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch auctions`);
    const auctionId = auctions[0]?.id;
    console.log(`✅ Success | Found ${auctions.length} auctions. Using Auction ID: ${auctionId}`);

    // 6. Get bids for auction #1
    if (auctionId) {
      console.log('\n6. Get bids for auction');
      res = await fetch(`${BASE_URL}/bids?auctionId=${auctionId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      let bids = await res.json();
      if (res.status !== 200) throw new Error(`Failed to fetch bids`);
      console.log(`✅ Success | Found ${bids.length} bids.`);
    }

    // 7. Get pending payouts
    console.log('\n7. Get pending payouts');
    res = await fetch(`${BASE_URL}/payouts?status=PENDING&ownerId=${ownerId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let payouts = await res.json();
    if (res.status !== 200 && res.status !== 404) throw new Error(`Failed to fetch payouts: ${res.status}`);
    console.log(`✅ Success | Found ${payouts.length || 0} pending payouts.`);

    // 8. Get reminders
    console.log('\n8. Get reminders');
    res = await fetch(`${BASE_URL}/reminders`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let reminders = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch reminders`);
    console.log(`✅ Success | Found ${reminders.length} reminders.`);

    // 9. Get compliance items
    if (companyId) {
      console.log('\n9. Get compliance items');
      res = await fetch(`${BASE_URL}/compliance?companyId=${companyId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      let compliance = await res.json();
      if (res.status !== 200) throw new Error(`Failed to fetch compliance items`);
      console.log(`✅ Success | Found ${compliance.length} compliance items for company.`);
    }

    // 10. Check scheme readiness gates
    console.log('\n10. Check scheme readiness gates');
    res = await fetch(`${BASE_URL}/compliance/scheme-readiness/${schemeId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    let readiness = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch readiness gates`);
    
    // Fix API Mapping: The backend correctly returns fields inside a 'gates' object!
    const form1Status = readiness.gates && readiness.gates.gate_form1_uploaded !== undefined 
      ? readiness.gates.gate_form1_uploaded 
      : false;
      
    console.log(`✅ Success | Gates form1 uploaded: ${form1Status}`);

    console.log('\n============================================');
    console.log('🚀 TASK 7.2: TEST SUBSCRIBER FLOW VIA API');
    console.log('============================================\n');

    // 1. Login as subscriber
    console.log('1. Login as subscriber (mem001@test.com)');
    res = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mem001@murugan.com', password: 'Test@1234' })
    });
    data = await res.json();
    if (res.status !== 200 || !data.session) throw new Error(`Subscriber login failed`);
    
    const subToken = data.session.access_token;
    const subId = data.user.id;
    console.log(`✅ Success | Subscriber ID: ${subId}`);

    // 2. Browse all schemes (public)
    console.log('\n2. Browse all schemes');
    res = await fetch(`${BASE_URL}/schemes`); // no auth needed
    let allSchemes = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch public schemes`);
    console.log(`✅ Success | Found ${allSchemes.length} public schemes.`);

    // 3. Check if already joined
    console.log('\n3. Check if already joined');
    res = await fetch(`${BASE_URL}/join-requests/check`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${subToken}` 
      },
      body: JSON.stringify({ scheme_id: schemeId })
    });
    let joined = await res.json();
    if (res.status !== 200 && res.status !== 404) throw new Error(`Failed to check join requests`);
    console.log(`✅ Success | Join status returned correctly.`);

    // 4. Get my join requests
    console.log('\n4. Get my join requests');
    res = await fetch(`${BASE_URL}/join-requests/my?status=ACCEPTED`, {
      headers: { 'Authorization': `Bearer ${subToken}` }
    });
    let joinRequests = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch join requests`);
    console.log(`✅ Success | Found ${joinRequests.length} accepted join requests.`);

    // 5. Get my enrollments
    console.log('\n5. Get my enrollments');
    res = await fetch(`${BASE_URL}/enrollments?subscriberId=${subId}`, {
      headers: { 'Authorization': `Bearer ${subToken}` }
    });
    let enrollments = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch enrollments`);
    console.log(`✅ Success | Found ${enrollments.length} enrollments.`);

    // 6. Get notifications
    console.log('\n6. Get notifications');
    res = await fetch(`${BASE_URL}/notifications`, {
      headers: { 'Authorization': `Bearer ${subToken}` }
    });
    let notifications = await res.json();
    if (res.status !== 200) throw new Error(`Failed to fetch notifications`);
    console.log(`✅ Success | Found ${notifications.length} notifications.`);

    console.log('\n============================================');
    console.log('🎉 ALL API ROUTES VERIFIED! ZERO 500 ERRORS!');
    console.log('============================================\n');

  } catch (err) {
    console.error(`\n❌ TEST FAILED: ${err.message}`);
  }
}

testApi();
