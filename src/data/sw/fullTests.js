/**
 * 5 đề Speaking + 5 đề Writing đầy đủ, làm ngay trong app.
 *
 *  - Đoạn đọc to (Speaking câu 1–2): trích từ website của NPS, NASA, NOAA (tài liệu chính phủ Mỹ, public domain).
 *  - Ảnh: Wikimedia Commons, tác giả và giấy phép nằm trong public/sw/images/credits.json.
 *  - Câu hỏi, bảng thông tin, email, đề luận: biên soạn mới theo định dạng ETS, không phải đề thi của ETS
 *    và không lấy từ trang luyện thi nào.
 *  - File giọng đọc câu hỏi: public/sw/audio/<id đề>-q<số câu>.mp3.
 */
const AUTHORED = { name: "Câu hỏi biên soạn theo định dạng ETS" };
const nps = (path) => ({ name: "National Park Service (public domain)", url: `https://www.nps.gov/${path}` });
const nasa = (path) => ({ name: "NASA (public domain)", url: `https://science.nasa.gov/${path}` });
const noaa = (path) => ({ name: "NOAA (public domain)", url: `https://oceanservice.noaa.gov/${path}` });

const speaking = [
  {
    passages: [
      ["The Information Office is open year-round. During summer, the office is open from 8 am to 4 pm daily. During the winter season, the office is open from 8 am to 4 pm Monday through Friday, and from 8 am to noon on Saturdays and Sundays.", nps("romo/planyourvisit/index.htm")],
      ["Earth has a very hospitable temperature and mix of chemicals that have made life abundant here. Most notably, Earth is unique in that most of our planet is covered in liquid water, since the temperature allows liquid water to exist for extended periods of time. Earth's vast oceans provided a convenient place for life to begin about 3.8 billion years ago.", nasa("earth/facts/")],
    ],
    photos: ["full-s1-q3", "full-s1-q4"],
    interview: {
      intro: "Imagine that a marketing company is doing research in your area. You have agreed to participate in a telephone interview about public transportation.",
      questions: [
        "How often do you use public transportation, and where do you usually go?",
        "What do you usually do while you are traveling on a bus or a train?",
        "Would you use public transportation more often if the tickets were cheaper? Why or why not?",
      ],
    },
    info: {
      text: `Riverside Business Technology Workshop
Saturday, March 14 · Harbor Hotel, Conference Room B
Registration fee: $45 (lunch included)

9:00 – 9:45  Welcome and keynote: Working Smarter with Cloud Tools (Daniel Reyes)
9:45 – 11:00  Workshop: Building a Company Website (Mina Park)
11:00 – 12:15  Workshop: Protecting Customer Data (Robert Allen)
12:15 – 1:30  Lunch, Garden Restaurant
1:30 – 2:45  Workshop: Social Media for Small Businesses (Mina Park)
2:45 – 4:00  Panel discussion: Hiring Remote Staff — CANCELED
4:00 – 4:30  Closing remarks (Daniel Reyes)`,
      questions: [
        "Hi, this is Chris Morgan. I registered for the technology workshop, but I lost the schedule you sent me. I hope you can answer a few questions. What date is the workshop, and where will it be held?",
        "I heard there's a panel discussion about hiring remote staff. I can attend that session at two forty-five, right?",
        "Mina Park gave an excellent talk at an event I went to last year. Can you give me all the details about any sessions that Mina Park will be leading?",
      ],
    },
    opinion: "Do you agree or disagree with the following statement? Companies should allow their employees to work from home at least two days a week. Give reasons or examples to support your opinion.",
  },
  {
    passages: [
      ["The summer months of June through September are the busiest time of year. No reservations are required for entrance to the park. Reservations can be made for Hoh, Kalaloch, Fairholme, Mora, Sol Duc and Staircase campgrounds and popular wilderness camping areas. All other camp sites are first come, first served.", nps("olym/planyourvisit/index.htm")],
      ["Jupiter is a world of extremes. It's the largest planet in our solar system – if it were a hollow shell, 1,000 Earths could fit inside. It's also the oldest planet, forming from the dust and gases left over from the Sun's formation 4.6 billion years ago. But it has the shortest day in the solar system, taking about 9.9 hours to spin around once on its axis.", nasa("jupiter/facts/")],
    ],
    photos: ["full-s2-q3", "full-s2-q4"],
    interview: {
      intro: "Imagine that an American magazine is writing an article about shopping habits. You have agreed to answer some questions for a reporter.",
      questions: [
        "When was the last time you bought something online, and what was it?",
        "Who do you usually ask for advice before you buy something expensive?",
        "Describe one advantage and one disadvantage of buying clothes on the Internet.",
      ],
    },
    info: {
      text: `Business Trip Itinerary: Laura Chen
Singapore, June 8–10

Monday, June 8
7:10 a.m.  Depart Ho Chi Minh City, Flight 651
10:15 a.m.  Arrive at Changi Airport, Singapore
12:30 p.m.  Check in at Orchard View Hotel
3:00 p.m.  Meeting with Apex Logistics, main office

Tuesday, June 9
9:30 a.m.  Tour of the distribution center
1:00 p.m.  Lunch with the regional sales team
4:00 p.m.  Presentation: Second-Quarter Sales Results

Wednesday, June 10
10:00 a.m.  Contract signing with Apex Logistics
6:45 p.m.  Depart Singapore, Flight 652`,
      questions: [
        "Hello, this is Laura Chen. My laptop isn't working, so I can't open the itinerary you prepared for my trip. Could you help me with a few things? What time does my flight leave Ho Chi Minh City, and what's the flight number?",
        "I think I'll have the whole afternoon free on the day I arrive, so I was planning to visit a friend at three o'clock. That's okay, isn't it?",
        "Could you tell me all of the activities that are scheduled for me on Tuesday?",
      ],
    },
    opinion: "Some people prefer to buy a product from a well-known brand. Other people prefer to buy a cheaper product from a brand they do not know. Which do you prefer? Give reasons or examples to support your opinion.",
  },
  {
    passages: [
      ["In 2026, advanced timed-entry reservations will not be required at Arches. Visitors may enter the park at any time during operating hours. Vehicles may be diverted from park entrances when areas become too congested. Reservations continue to be required for Devils Garden Campground and self-guided and ranger-led Fiery Furnace hikes.", nps("arch/planyourvisit/index.htm")],
      ["Earth is the only planet in the solar system whose English name does not come from Greek or Roman mythology. The name was taken from Old English and Germanic. It simply means \"the ground.\" There are, of course, many names for our planet in the thousands of languages spoken by the people of the third planet from the Sun.", nasa("earth/facts/")],
    ],
    photos: ["full-s3-q3", "full-s3-q4"],
    interview: {
      intro: "Imagine that a radio station is conducting a survey about free-time activities. You have agreed to answer some questions over the phone.",
      questions: [
        "How often do you exercise, and what kind of exercise do you do?",
        "Do you prefer to exercise alone or with other people?",
        "If a new fitness center opened near your home, what would make you decide to join it?",
      ],
    },
    info: {
      text: `Greenwood Community Center: Summer Cooking Classes
July 6 – August 14 · All classes are held in Kitchen Studio 2

Mondays, 6:00–7:30 p.m. · Basic Baking · Anna Lewis · $120
Tuesdays, 6:30–8:00 p.m. · Vietnamese Home Cooking · Huong Tran · $140
Thursdays, 12:00–1:00 p.m. · Healthy Lunch Boxes · Mark Evans · $90
Fridays, 6:00–8:00 p.m. · Italian Desserts · Anna Lewis · $150 (class is full)
Saturdays, 10:00 a.m.–noon · Grilling for Beginners · Mark Evans · $130

Register by June 26 and receive a 10% discount.
All ingredients are included in the fee.`,
      questions: [
        "Hi, I saw a poster about your summer cooking classes and I have a few questions. When do the classes start and end, and where are they held?",
        "A friend told me that I'll need to buy my own ingredients for the classes. Is that correct?",
        "I've heard that Anna Lewis is a great teacher. Could you tell me everything about the classes that Anna Lewis will be teaching this summer?",
      ],
    },
    opinion: "Do you agree or disagree with the following statement? It is more important for a manager to be a good listener than to be an expert in the job. Use specific reasons or examples to support your opinion.",
  },
  {
    passages: [
      ["From black bears to salamanders, old-growth forests to spring wildflowers, log cabins to gristmills... the park offers myriad opportunities for exploring and discovering both the natural and cultural history of these ancient mountains. Great Smoky Mountains National Park covers 522,427 acres, divided almost evenly between Tennessee and North Carolina.", nps("grsm/planyourvisit/index.htm")],
      ["Tides are very long-period waves that move through the ocean in response to the forces exerted by the moon and sun. Tides originate in the ocean and progress toward the coastlines where they appear as the regular rise and fall of the sea surface.", noaa("facts/tides.html")],
    ],
    photos: ["full-s4-q3", "full-s4-q4"],
    interview: {
      intro: "Imagine that a friend from another country is planning to visit your city. You are talking with your friend on the telephone about places to eat.",
      questions: [
        "What is a good restaurant near where you live, and how can I get there?",
        "What dish would you recommend that I try first?",
        "If I only have one free evening in your city, how do you think I should spend it? Why?",
      ],
    },
    info: {
      text: `Northwest Medical Group: Interviews for Office Administrator
Wednesday, September 23 · Room 405
Interviewers: Helen Ross and Tom Baker

9:00 a.m.  James Carter · Receptionist, City Dental Clinic · 4 years of experience
10:00 a.m.  Sarah Kim · Office assistant, Lakeside High School · 2 years of experience
11:00 a.m.  David Nguyen · Billing clerk, Central Hospital · 7 years of experience
1:30 p.m.  Emily Brown · Secretary, Parker Law Office · 5 years of experience (interview moved to Friday, September 25)
2:30 p.m.  Kevin Lee · Records clerk, Eastside Clinic · 3 years of experience`,
      questions: [
        "Hi, this is Helen Ross. I'm on my way to the office and I don't have the interview schedule with me. Where are we holding the interviews on Wednesday, and what time is the first one?",
        "I'm pretty sure we're interviewing Emily Brown on Wednesday afternoon. Is that right?",
        "We'd really like to hire someone who knows how a medical office works. Can you tell me about all of the candidates who are currently working at a clinic or a hospital?",
      ],
    },
    opinion: "Some people like to work for a large international company. Others prefer to work for a small local business. Which would you prefer? Use specific reasons or examples to support your opinion.",
  },
  {
    passages: [
      ["During the summer of 2027, the Tusayan Route will provide free shuttle bus service between the NPS South Rim Visitor Center, to the gateway community of Tusayan. After making four stops in Tusayan, the bus returns 6.8 miles to the Visitor Center inside the park.", nps("grca/planyourvisit/shuttle-buses.htm")],
      ["Jupiter's signature stripes and swirls are actually cold, windy clouds of ammonia and water, floating in an atmosphere of hydrogen and helium. The dark orange stripes are called belts, while the lighter bands are called zones, and they flow east and west in opposite directions. Jupiter’s iconic Great Red Spot is a giant storm bigger than Earth that has raged for hundreds of years.", nasa("jupiter/facts/")],
    ],
    photos: ["full-s5-q3", "full-s5-q4"],
    interview: {
      intro: "Imagine that a company that makes mobile phone apps is doing a survey. You have agreed to answer some questions about how you learn English.",
      questions: [
        "How long have you been learning English, and where do you study it?",
        "Which do you find more difficult, speaking in English or writing in English?",
        "What features would make you want to pay for an English-learning app?",
      ],
    },
    info: {
      text: `Lakeview City Book Festival
Sunday, November 8 · Lakeview Public Library · Free admission

10:00–11:00 a.m.  Storytelling for Children, Children's Room
11:00 a.m.–noon  Author Talk: "The Quiet Harbor" with Jane Howard, Main Hall
Noon–1:00 p.m.  Used Book Sale, Front Lawn (moves to the Lobby if it rains)
1:00–2:30 p.m.  Workshop: How to Publish Your First Book with Alan Price, Room 201 ($15, registration required)
2:30–3:30 p.m.  Poetry Reading by local high school students, Main Hall
3:30–4:00 p.m.  Book Signing with Jane Howard, Lobby`,
      questions: [
        "Hello, I'm thinking of going to the book festival and I have some questions. What day is it, and how much does it cost to get in?",
        "The weather report says it might rain that day. Does that mean the used book sale will be canceled?",
        "I'm a big fan of Jane Howard. Could you tell me about all of the events that Jane Howard will be part of?",
      ],
    },
    opinion: "Do you agree or disagree with the following statement? Universities should require all students to learn at least one foreign language. Give reasons or examples to support your opinion.",
  },
];

const essay = (body) => `${body}\n\nUse specific reasons and examples to support your opinion. Typically, an effective essay will contain a minimum of 300 words.`;

const writing = [
  {
    pictures: ["", "", "", "", ""],
    emails: [
      `From: Karen White, Office Manager
To: New employees
Subject: Your first week
Sent: April 3, 9:12 a.m.

Welcome to Brightline Insurance! Before you start next Monday, I want to make sure you have everything you need. Please let me know if you need any equipment or software for your job, and whether there is anything you would like to know about our office.

Karen

Directions: Respond to the e-mail as if you are a new employee. In your e-mail, make TWO requests for equipment or software and ask ONE question about the office.`,
      `From: Golden Palm Hotel
To: Hotel guest
Subject: How was your stay?
Sent: May 20, 2:45 p.m.

Thank you for choosing the Golden Palm Hotel. We are always looking for ways to improve our service. We would be grateful if you could take a few minutes to tell us about your experience with us last week.

Guest Relations Team

Directions: Respond to the e-mail as if you stayed at the hotel last week. In your e-mail, describe TWO problems you had and make ONE suggestion for improvement.`,
    ],
    essay: essay("Some people believe that it is better to stay with one company for their entire career. Others believe that it is better to change jobs every few years. Which view do you agree with?"),
  },
  {
    pictures: ["", "", "", "", ""],
    emails: [
      `From: Paul Adams, Building Manager
To: Residents of Maple Court
Subject: Elevator maintenance
Sent: September 14, 4:30 p.m.

Dear residents,

The elevator in our building will be out of service from October 5 to October 9 for maintenance. I know this may be inconvenient for some of you. Please write to me if this will cause any difficulties, so that I can try to help.

Paul Adams

Directions: Respond to the e-mail as if you live on the eighth floor of Maple Court. In your e-mail, explain TWO problems that this will cause you and make ONE suggestion.`,
      `From: Lisa Brown
To: Marketing team
Subject: Company picnic
Sent: June 2, 11:05 a.m.

Hi everyone,

It's time to plan our summer company picnic, and I'd like your help. We have a budget for about 60 people and we're looking at a Saturday in July. Do you have any ideas about what we could do there?

Lisa

Directions: Respond to the e-mail as if you work on the marketing team. In your e-mail, suggest TWO activities and ask ONE question about the picnic.`,
    ],
    essay: essay("Do you agree or disagree with the following statement? Technology has made it harder for people to balance their work and their personal lives."),
  },
  {
    pictures: ["", "", "", "", ""],
    emails: [
      `From: City Fitness Club
To: Club member
Subject: Changes to our opening hours
Sent: January 9, 8:00 a.m.

Dear member,

Starting February 1, City Fitness Club will open at 8:00 a.m. instead of 6:00 a.m. on weekdays. We value your opinion and would like to know how this change will affect you.

Club Management

Directions: Respond to the e-mail as if you are a member who exercises before work. In your e-mail, describe ONE problem with the change and make TWO suggestions.`,
      `From: Nathan Cole, Event Coordinator
To: Guest speaker
Subject: Speaking at our career day
Sent: March 18, 3:20 p.m.

Hello,

Our university is organizing a career day for final-year students on May 7, and one of our graduates suggested that you might be willing to give a short talk about your job. Would you be interested in joining us?

Best regards,
Nathan Cole

Directions: Respond to the e-mail as if you are interested in speaking at the event. In your e-mail, suggest TWO topics you could talk about and ask TWO questions about the event.`,
    ],
    essay: essay("Some people think that companies should spend more money on training their current employees. Others think that companies should spend that money on hiring new employees who already have experience. Which do you think is the better choice?"),
  },
  {
    pictures: ["", "", "", "", ""],
    emails: [
      `From: Office Supplies Direct
To: Purchasing department
Subject: Delay of your order
Sent: November 12, 10:40 a.m.

Dear customer,

We are sorry to inform you that the 20 office chairs you ordered on November 2 will not arrive until December 15 because of a problem at our factory. Please let us know how you would like us to proceed.

Customer Service

Directions: Respond to the e-mail as if you placed the order for your company. In your e-mail, explain ONE reason why the delay is a problem and make TWO requests.`,
      `From: Julia Stone
To: Team members
Subject: New colleague from overseas
Sent: August 25, 1:15 p.m.

Hi all,

Kenji Sato from our Osaka office will be joining our team for six months starting September 7. It will be Kenji's first time living in our city. Could you send me some advice that I can pass on to help Kenji settle in?

Thanks,
Julia

Directions: Respond to the e-mail as if you are a member of the team. In your e-mail, give THREE pieces of advice about living in your city.`,
    ],
    essay: essay("Do you agree or disagree with the following statement? Good customer service is more important to the success of a business than low prices."),
  },
  {
    pictures: ["", "", "", "", ""],
    emails: [
      `From: Sunrise Language School
To: Current students
Subject: New evening course
Sent: February 6, 5:55 p.m.

Dear student,

We are planning to open a new evening course in Business English this spring. Before we set the schedule, we would like to hear from our current students. Would this course interest you? If so, what would you want to learn?

Academic Office

Directions: Respond to the e-mail as if you are a student at the school. In your e-mail, describe TWO things you would like to learn and ask ONE question about the course.`,
      `From: Mark Jensen, IT Department
To: All staff
Subject: New booking software
Sent: October 19, 9:48 a.m.

Hello everyone,

Last month we started using new software to book meeting rooms. Before we renew our contract, I'd like to know how it is working for you. Please reply with your comments.

Mark

Directions: Respond to the e-mail as if you work at the company. In your e-mail, describe ONE thing you like about the software, describe ONE problem you have had, and make ONE suggestion.`,
    ],
    essay: essay("Some people learn new skills best by taking a class. Others learn best by doing the job and learning from their mistakes. Which way of learning do you think is more effective?"),
  },
];

// Hai từ cho sẵn của câu 1–5 Writing, theo tên ảnh.
const sentenceWords = require("./sentenceWords.json");

function buildFullTests(photo) {
  const audio = (testId, no) => `/sw/audio/${testId}-q${no}.mp3`;

  const speakingTests = speaking.map((set, index) => {
    const id = `full-speaking-${index + 1}`;
    const spoken = (no, type, fields) => ({ no, type, ...fields, audio: audio(id, no), source: AUTHORED });
    const [q5, q6, q7] = set.interview.questions;
    const [q8, q9, q10] = set.info.questions;
    const { intro } = set.interview;

    return {
      id,
      kind: "full",
      skill: "speaking",
      title: `TOEIC Speaking — Đề luyện ${index + 1}`,
      description: "Đề luyện theo format ETS: đủ 11 câu, khoảng 20 phút, có audio câu hỏi, đếm giờ và thu âm.",
      external: false,
      questions: [
        ...set.passages.map(([text, source], i) => ({ no: i + 1, type: "read_aloud", text, source })),
        ...set.photos.map((name, i) => ({ no: i + 3, type: "describe_picture", ...photo(name) })),
        spoken(5, "respond_short", { info: intro, prompt: q5 }),
        spoken(6, "respond_short", { info: intro, prompt: q6 }),
        spoken(7, "respond_long", { info: intro, prompt: q7 }),
        spoken(8, "info_short", { info: set.info.text, prompt: q8 }),
        spoken(9, "info_short", { info: set.info.text, prompt: q9 }),
        spoken(10, "info_long", { info: set.info.text, prompt: q10 }),
        spoken(11, "opinion", { prompt: set.opinion }),
      ],
    };
  });

  const writingTests = writing.map((set, index) => {
    const id = `full-writing-${index + 1}`;
    return {
      id,
      kind: "full",
      skill: "writing",
      title: `TOEIC Writing — Đề luyện ${index + 1}`,
      description: "Đề luyện theo format ETS: đủ 8 câu, 60 phút gồm 5 câu viết theo tranh, 2 email và 1 bài luận.",
      external: false,
      questions: [
        ...set.pictures.map((_, i) => {
          const name = `full-w${index + 1}-q${i + 1}`;
          return { no: i + 1, type: "write_sentence", words: sentenceWords[name], ...photo(name) };
        }),
        ...set.emails.map((prompt, i) => ({ no: i + 6, type: "email", prompt, source: AUTHORED })),
        { no: 8, type: "essay", prompt: set.essay, source: AUTHORED },
      ],
    };
  });

  return [...speakingTests, ...writingTests];
}

module.exports = { buildFullTests, speaking };
